import { ownProjectData, isOwnedPCB } from '../project/immutable';
import { MAX_BOARD_ZONES, MAX_NATIVE_PCB_NODES } from '../project/size-limits';
import { pointBounds } from '../point-bounds';
import { type BoardZone, type PCB, requireSupportedPCBCopper, samePCBTrackCopper } from './board';
import { samePCBFillRules, type PCBFillRuleContext } from './clearance-sources';
import { insidePolygon, makeBoundsIndex, queryBoundsIndex } from './collision';
import { projectFillClearance, preparePCBFillRules, teardropQueryMargin } from './fill/rules';
import { defaultPCBTeardropThermal } from './teardrop-settings';
import { planCopperFill, solveCopperFill } from './fill/solve';
import { applyPCBFillContours, type PCBFillSolver } from './fill/preparation';
import { assertPCBLockedEdits } from './lock';
import {
  filledZonePolygons,
  offsetPolygons,
  polygonResolution,
  subtractPolygons,
  zonePolygon,
} from './polygons';
import {
  defaultTeardropParameters,
  findTeardropSites,
  teardropTargets,
  type TeardropParameters,
  type TeardropSite,
  type TeardropTarget,
} from './teardrop-geometry';
import type { PCBTeardropSettings } from './teardrops';

export type PCBTeardropInput = {
  action: 'add' | 'replace' | 'remove';
  netId?: string;
  targets?: TeardropTarget[];
  roundOnly?: boolean;
  settings?: Partial<TeardropParameters>;
  allowPartial?: boolean;
};

// The native copper barrier accepts only this exact, privately prepared
// candidate for one immutable board and set of rules. No stamps are serialized.
const prepared = new WeakMap<PCB, { basis: WeakSet<PCB>; rules?: PCBFillRuleContext }>();
export function isPCBTeardropEdit(
  previous: PCB | null | undefined,
  next: PCB | null | undefined,
  rules: () => PCBFillRuleContext,
) {
  const edit = next && prepared.get(next);
  return !!previous && !!edit && edit.basis.has(previous) && samePCBFillRules(edit.rules, rules());
}

export function teardropInventory(board: PCB, netId?: string) {
  const zones = board.zones.filter((z) => z.teardrop && (!netId || z.netId === netId));
  const enabled = (item: { netId: string | null; teardrops?: PCBTeardropSettings }) =>
    !!item.teardrops?.enabled && (!netId || item.netId === netId);
  const owners =
    board.vias.filter(enabled).length +
    board.footprints.reduce((n, f) => n + f.pads.filter(enabled).length, 0);
  return { zones: zones.length, owners };
}

// A scope can contain mixed or partial native settings. Only offer a
// reusable preset when every active owner has the same complete record.
export function sharedTeardropSettings(board: PCB, netId?: string): TeardropParameters | undefined {
  let shared: PCBTeardropSettings | undefined;
  for (const items of [board.vias, ...board.footprints.map((f) => f.pads)]) {
    for (const item of items) {
      if ((netId && item.netId !== netId) || !item.teardrops?.enabled) continue;
      if (shared && !sameRecord(shared, item.teardrops)) return;
      shared = item.teardrops;
    }
  }
  if (!shared) return;
  const { enabled: _flag, ...settings } = shared;
  const keys = Object.keys(defaultTeardropParameters) as (keyof TeardropParameters)[];
  if (keys.every((key) => typeof settings[key] === typeof defaultTeardropParameters[key]))
    return settings as TeardropParameters;
}

function parameters(input: PCBTeardropInput) {
  if (
    (input.allowPartial !== undefined && typeof input.allowPartial !== 'boolean') ||
    (input.roundOnly !== undefined && typeof input.roundOnly !== 'boolean') ||
    (input.targets !== undefined && !Array.isArray(input.targets)) ||
    (input.settings !== undefined &&
      (!input.settings || typeof input.settings !== 'object' || Array.isArray(input.settings)))
  )
    throw new Error('Invalid teardrop options.');
  if (
    input.action === 'remove' &&
    (input.targets ||
      input.settings ||
      input.roundOnly !== undefined ||
      input.allowPartial !== undefined)
  )
    throw new Error('Remove only accepts a board or net scope.');
  const targets = input.targets ?? ['pth', 'smd', 'via'];
  if (
    !targets.length ||
    new Set(targets).size !== targets.length ||
    targets.some((t) => !teardropTargets.includes(t))
  )
    throw new Error('Choose at least one valid teardrop target.');
  const settings = { ...defaultTeardropParameters, ...input.settings };
  for (const [k, v] of Object.entries(settings)) {
    const key = k as keyof TeardropParameters;
    if (
      !Object.hasOwn(defaultTeardropParameters, key) ||
      typeof v !== typeof defaultTeardropParameters[key]
    )
      throw new Error('Invalid teardrop parameter.');
    if (typeof v === 'number') {
      const limit =
        key === 'maxWidth' || key === 'maxLength' ? 1000 : key === 'bestLengthRatio' ? 2 : 1;
      if (!(v > 0 && v <= limit))
        throw new Error(
          key === 'maxWidth' || key === 'maxLength'
            ? 'Maximum length and width must be positive and at most 1,000 mm.'
            : 'Length must be above 0% and at most 200%. Width and filter must be above 0% and at most 100%.',
        );
    }
  }
  return { targets: new Set<TeardropTarget>(targets), settings };
}

// Solve the proposed flares together. Ordinary pours yield to this copper
// when Core refreshes them. Existing teardrops outside this scope and every
// keepout, including footprint regions, remain physical constraints.
function clipPlan(board: PCB, candidates: TeardropSite[], rules?: PCBFillRuleContext) {
  if (!candidates.length) return;
  const zones: BoardZone[] = board.zones.filter((z) => z.keepout || z.teardrop);
  for (const { zone } of candidates) {
    const { teardrop: _kind, ...region } = zone;
    zones.push(region);
  }
  const footprints = board.footprints.map((f) =>
    f.zones?.length ? { ...f, zones: f.zones.filter((z) => z.keepout) } : f,
  );
  return {
    ...planCopperFill({ ...board, zones, footprints }, undefined, undefined, rules),
    teardropClips: true as const,
  };
}

function acceptedSites(candidates: TeardropSite[], solved?: PCB) {
  if (!solved) return [];
  const zones = solved.zones.filter((z) => !z.keepout && !z.teardrop);
  const polygons = filledZonePolygons(zones);
  const valid: TeardropSite[] = [];
  for (const [i, site] of candidates.entries()) {
    const saved = zones[i];
    if (saved?.id !== site.zone.id) throw new Error('Unexpected teardrop clip order.');
    const pieces = polygons.get(site.zone.id);
    if (!pieces) throw new Error('Missing teardrop clipping result.');
    // A clipped sliver must not appear as a successful connection.
    if (
      saved.filledPolygons?.length !== 1 ||
      pieces.length !== 1 ||
      pieces[0].holes.length ||
      !insidePolygon(site.root, pieces[0]) ||
      !insidePolygon(site.tip, pieces[0])
    )
      continue;
    // Clipping and saved contour decoding each round to the integer grid.
    const envelope = offsetPolygons([zonePolygon(site.zone)], 3 * polygonResolution);
    if (subtractPolygons(pieces, envelope).length)
      throw new Error('Calculated copper falls outside its teardrop outline.');
    // A keepout can leave a connected strip entirely inside the original
    // track and land. Require a real shoulder beyond both, allowing for
    // rounding to the clipping grid at each of the two intersections.
    const { start, end, width } = site.track;
    const dx = end.x - start.x,
      dy = end.y - start.y;
    const limit = Math.hypot(dx, dy) * (width / 2 + 2 * polygonResolution);
    const exposed = subtractPolygons(pieces, [site.land]);
    if (
      !exposed.some(({ outer }) =>
        outer.some((p) => Math.abs(dx * (p.y - start.y) - dy * (p.x - start.x)) > limit),
      )
    )
      continue;
    valid.push({
      ...site,
      zone: { ...site.zone, filledPolygons: [{ points: saved.filledPolygons![0].points }] },
    });
  }
  return valid;
}

type Owner = { id: string; netId: string | null; teardrops?: PCBTeardropSettings };

function withOwners(
  board: PCB,
  zones: BoardZone[],
  used: ReadonlySet<string>,
  netId?: string,
  settings?: TeardropParameters,
) {
  function update<T extends Owner>(item: T): T {
    if (netId && item.netId !== netId) return item;
    if (used.has(item.id)) {
      if (!settings) return item;
      const teardrops = { ...settings, enabled: true };
      return item.teardrops && sameRecord(teardrops, item.teardrops)
        ? item
        : { ...item, teardrops };
    }
    return item.teardrops?.enabled
      ? { ...item, teardrops: { ...item.teardrops, enabled: false } }
      : item;
  }
  // Native files can interleave contours from different nets and order
  // their fields differently. Replacing an identical set is a no-op.
  if (settings && zones.length === board.zones.length) {
    const existing = new Map(board.zones.filter((z) => z.teardrop).map((z) => [z.id, z]));
    if (
      zones.every((z) => {
        if (!z.teardrop) return true;
        const old = existing.get(z.id);
        return old && sameRecord(old, z);
      })
    )
      zones = board.zones;
  }
  const candidate: PCB = {
    ...board,
    zones,
    vias: board.vias.map(update),
    footprints: board.footprints.map((f) => {
      const pads = f.pads.map(update);
      return pads.some((p, i) => p !== f.pads[i]) ? { ...f, pads } : f;
    }),
  };
  assertPCBLockedEdits(board, candidate);
  return ownProjectData(candidate, board, MAX_NATIVE_PCB_NODES);
}

const protectedCopper = (): never => {
  throw new Error(
    'Use Teardrops to replace or remove native teardrops before editing this copper, or edit in Source.',
  );
};

function sameRecord<T extends object>(left: T, right: T) {
  if (left === right) return true;
  const keys = Object.keys(left) as (keyof T)[];
  return (
    keys.length === Object.keys(right).length &&
    keys.every(
      (k) =>
        Object.hasOwn(right, k) &&
        (left[k] === right[k] || JSON.stringify(left[k]) === JSON.stringify(right[k])),
    )
  );
}

type Attachments = { owners: Map<string, TeardropParameters>; ids: Set<string> };
type AttachmentCheck = { rules?: PCBFillRuleContext; attachments: Attachments };
// A provisional move can share all but one flare with its accepted basis.
// Keep the exact basis valid across many different poses.
const verified = new WeakMap<PCB, AttachmentCheck>();
// A following ordinary refill can create a new board around identical
// attachments. Transfer a check only across the exact immutable inputs.
const afterFill = new WeakMap<
  BoardZone,
  {
    check: AttachmentCheck;
    id: string;
    inputs: WeakSet<object>[];
    order: WeakMap<BoardZone, number>;
    size: number;
  }
>();
const inputs = (b: PCB) => [b.layers, b.tracks, b.vias, b.footprints, b.graphics, b.nets];
const regions = (b: PCB) => b.zones.filter((z) => z.teardrop || z.keepout);
const firstFlare = (b: PCB) => b.zones.find((z) => z.teardrop);

function remember(board: PCB, attachments: Attachments, rules?: PCBFillRuleContext) {
  const first = firstFlare(board);
  if (!first || !isOwnedPCB(board)) return;
  const fixed = regions(board);
  const check = { rules: rules && { ...rules }, attachments };
  verified.set(board, check);
  afterFill.set(first, {
    check,
    id: board.id,
    inputs: inputs(board).map((value) => new WeakSet([value])),
    order: new WeakMap(fixed.map((z, i) => [z, i])),
    size: fixed.length,
  });
}

function recalled(board: PCB, rules?: PCBFillRuleContext) {
  if (!isOwnedPCB(board)) return;
  const current = verified.get(board);
  if (current && samePCBFillRules(current.rules, rules)) return current.attachments;
  const first = firstFlare(board);
  const proof = first && afterFill.get(first);
  if (
    !proof ||
    proof.id !== board.id ||
    !samePCBFillRules(proof.check.rules, rules) ||
    !inputs(board).every((item, i) => proof.inputs[i].has(item))
  )
    return;
  const fixed = regions(board);
  if (fixed.length === proof.size && fixed.every((z, i) => proof.order.get(z) === i)) {
    verified.set(board, proof.check);
    return proof.check.attachments;
  }
}

// The clipping planner uses this same conservative envelope for both
// candidate and obstacle searches. Include the old and new extents so a
// vacated gap can restore a neighbour as well as trim it on approach.
function changedJoints(
  before: PCB,
  after: PCB,
  selected: TeardropSite[],
  rules?: PCBFillRuleContext,
) {
  if (
    !isOwnedPCB(before) ||
    !isOwnedPCB(after) ||
    selected.length < 32 ||
    before.layers !== after.layers ||
    before.nets !== after.nets ||
    before.graphics !== after.graphics ||
    before.footprints !== after.footprints ||
    before.vias !== after.vias ||
    before.vias.some((v) => v.removeUnusedLayers)
  )
    return;
  if (before.zones !== after.zones) {
    const old = before.zones.filter((z) => z.keepout);
    const current = after.zones.filter((z) => z.keepout);
    if (old.length !== current.length || current.some((z, i) => z !== old[i])) return;
  }
  const limits = preparePCBFillRules(after, rules);
  const reach = teardropQueryMargin(
    limits.maximumGap(),
    projectFillClearance(rules),
    defaultPCBTeardropThermal,
  );
  const changed = new Set<string>();
  const old = new Map(before.zones.filter((z) => z.teardrop).map((z) => [z.id, z]));
  const next = new Map(selected.map((s) => [s.zone.id, s.zone]));
  const box = (z: BoardZone) => ({
    ...pointBounds(z.outline),
    id: z.id,
    layer: z.layer,
    netId: z.netId,
  });
  const entries = [...old.values()].map(box);
  for (const z of old.values()) {
    const current = next.get(z.id);
    if (current && sameRecord(z, { ...current, filledPolygons: z.filledPolygons })) continue;
    changed.add(z.id);
    if (current) entries.push(box(current));
  }
  let work = 0;
  const spend = () => {
    work++;
  };
  const index = makeBoundsIndex(entries, spend);
  function nearTrack(t: PCB['tracks'][number]) {
    queryBoundsIndex(
      index,
      pointBounds([t.start, t.end], t.width / 2),
      reach,
      (other) => {
        if (other.layer === t.layer && other.netId !== t.netId) changed.add(other.id);
      },
      spend,
    );
  }
  const prior = new Map(before.tracks.map((t) => [t.id, t]));
  for (const t of after.tracks) {
    const original = prior.get(t.id);
    prior.delete(t.id);
    if (original && samePCBTrackCopper(original, t)) continue;
    nearTrack(t);
    if (original) nearTrack(original);
    if (work > 500_000) return;
  }
  for (const t of prior.values()) {
    nearTrack(t);
    if (work > 500_000) return;
  }
  // Foreign proposals can clip each other in priority order. Re-solve
  // the complete connected neighbourhood, including removed neighbours.
  for (const id of changed) {
    for (const z of [old.get(id), next.get(id)])
      if (z) {
        queryBoundsIndex(
          index,
          box(z),
          reach,
          (other) => {
            if (other.layer === z.layer && other.netId !== z.netId) changed.add(other.id);
          },
          spend,
        );
        if (work > 500_000) return;
      }
  }
  return { changed, old };
}

function reclip(
  board: PCB,
  { owners, ids }: Attachments,
  rules?: PCBFillRuleContext,
  before?: PCB,
) {
  const plain = { ...board, zones: board.zones.filter((z) => !z.teardrop) };
  const { sites } = findTeardropSites(
    plain,
    undefined,
    new Set(['smd', 'pth', 'via']),
    false,
    defaultTeardropParameters,
    owners,
  );
  // Placement consent applies only to the exact earlier connections. Never
  // populate new ends, including previously blocked or covered neighbours.
  const selected = sites.filter((site) => ids.has(site.zone.id));
  const local = before && changedJoints(before, board, selected, rules);
  const dirty = local ? selected.filter((s) => local.changed.has(s.zone.id)) : selected;
  const plan = clipPlan(plain, dirty, rules);
  const clipped = acceptedSites(dirty, plan && solveCopperFill(plan));
  if (clipped.length !== dirty.length)
    throw new Error(
      'The edit blocks a teardrop. Remove it with Teardrops before changing the clearance.',
    );
  if (local)
    for (const site of selected) {
      if (!local.changed.has(site.zone.id))
        clipped.push({ ...site, zone: local.old.get(site.zone.id)! });
    }
  return new Map(clipped.map((s) => [s.zone.id, s]));
}

// A native zone has no owner field. A UUID alone is never sufficient. Prove
// each attachment from complete native parameters, its exact outline and its
// actual saved copper on this board with these rules. Track-end zones have
// no owner settings, so they stay fixed until explicitly replaced or removed.
function attachmentsFor(board: PCB, rules?: PCBFillRuleContext): Attachments {
  const cached = recalled(board, rules);
  if (cached) return cached;
  const zones = board.zones.filter((z) => z.teardrop);
  if (!zones.length || zones.some((z) => z.teardrop !== 'padvia' || z.locked))
    return protectedCopper();
  const owners = new Map<string, TeardropParameters>();
  const collect = ({ id, teardrops }: Owner) => {
    if (!teardrops?.enabled) return;
    const { enabled: _flag, ...params } = teardrops;
    const { settings } = parameters({ action: 'add', settings: params });
    if (!sameRecord(settings, params)) return protectedCopper();
    owners.set(id, settings);
  };
  board.vias.forEach(collect);
  for (const f of board.footprints) f.pads.forEach(collect);
  if (!owners.size || owners.size > zones.length) return protectedCopper();
  const attachments = { owners, ids: new Set(zones.map((z) => z.id)) };
  const solved = reclip(board, attachments, rules);
  const seen = new Set<string>();
  for (const z of zones) {
    const site = solved.get(z.id);
    if (!site || !sameRecord(z, site.zone)) return protectedCopper();
    seen.add(site.ownerId);
  }
  if (seen.size !== owners.size) return protectedCopper();
  remember(board, attachments, rules);
  return attachments;
}

export function checkTeardropAttachments(before: PCB, after: PCB, rules?: PCBFillRuleContext) {
  if (before.id !== after.id) return protectedCopper();
  const attachments = attachmentsFor(before, rules);
  if (before.zones !== after.zones) {
    const original = before.zones.filter((z) => z.teardrop);
    const current = after.zones.filter((z) => z.teardrop);
    if (original.length !== current.length || original.some((z, i) => !sameRecord(z, current[i])))
      return protectedCopper();
  }
  const check = (item: Owner) => {
    const params = attachments.owners.get(item.id);
    if (
      params
        ? !item.teardrops || !sameRecord({ ...params, enabled: true }, item.teardrops)
        : item.teardrops?.enabled
    )
      return protectedCopper();
  };
  if (before.vias !== after.vias) after.vias.forEach(check);
  if (before.footprints !== after.footprints)
    for (const f of after.footprints) f.pads.forEach(check);
}

export function refreshTeardropAttachments(
  before: PCB,
  after: PCB,
  rules?: PCBFillRuleContext,
  previousRules = rules,
) {
  checkTeardropAttachments(before, after, previousRules);
  const current = attachmentsFor(before, previousRules);
  const solved = reclip(
    after,
    current,
    rules,
    samePCBFillRules(rules, previousRules) ? before : undefined,
  );
  const used = new Set<string>();
  const zones: BoardZone[] = [];
  for (const z of after.zones) {
    if (!z.teardrop) {
      zones.push(z);
      continue;
    }
    const site = solved.get(z.id);
    if (!site) continue;
    used.add(site.ownerId);
    zones.push(sameRecord(z, site.zone) ? z : site.zone);
  }
  const board = withOwners(after, zones, used);
  // Reclip only retains or drops previously verified connections.
  const surviving =
    solved.size === current.ids.size
      ? current
      : {
          owners: new Map([...current.owners].filter(([id]) => used.has(id))),
          ids: new Set(solved.keys()),
        };
  remember(board, surviving, rules);
  return board;
}

/** A single replacement scope. An old KiCad zone does not identify
 * an individual pad, so replacement and removal always name a whole net or
 * the complete board. Never guess which saved contour belongs to a pad. */
function planTeardrops(board: PCB, input: PCBTeardropInput, rules?: PCBFillRuleContext) {
  const { action, netId } = input;
  if (!['add', 'replace', 'remove'].includes(action)) throw new Error('Choose a teardrop action.');
  if (netId !== undefined && (!netId || !board.nets.some((n) => n.id === netId)))
    throw new Error('Choose an existing board net.');
  const { targets, settings } = parameters(input);
  const old = teardropInventory(board, netId);
  const existing = !!(old.owners || old.zones);
  if (action === 'add' && existing)
    throw new Error('This scope already has teardrops. Choose Replace to regenerate them.');
  if (action !== 'add' && !existing) throw new Error('This scope has no active teardrops.');
  if (board.zones.some((z) => z.teardrop && z.locked && (!netId || z.netId === netId)))
    throw new Error('Unlock the teardrops in this scope before replacing or removing them.');
  requireSupportedPCBCopper(board, 'Teardrops', 'refill');
  if (board.tuningPatterns?.length)
    throw new Error('Teardrops are unavailable with native tuning patterns.');
  const keep = board.zones.filter((z) => !z.teardrop || (netId && z.netId !== netId));
  const { sites, covered } =
    action === 'remove'
      ? { sites: [], covered: 0 }
      : findTeardropSites(board, netId, targets, !!input.roundOnly, settings);
  const existingIds = new Set(keep.map((z) => z.id));
  for (const { zone } of sites) {
    if (existingIds.has(zone.id)) throw new Error('Duplicate teardrop attachment.');
    existingIds.add(zone.id);
  }
  if (existingIds.size > MAX_BOARD_ZONES) throw new Error('Teardrops exceed the board zone limit.');
  const plan = clipPlan({ ...board, zones: keep }, sites, rules);
  const allowPartial = input.allowPartial === true;
  function finish(solved?: PCB) {
    const placed = acceptedSites(sites, solved);
    const blocked = sites.length - placed.length;
    if (action !== 'remove' && !placed.length)
      throw new Error(
        blocked
          ? 'Clearance or the board boundary blocks every teardrop.'
          : 'No eligible track ends. Check the target types, net, locks and size limits.',
      );
    if (blocked && !allowPartial)
      throw new Error(
        `${blocked} teardrop connections are blocked. Allow partial placement to use the other ${placed.length}.`,
      );
    const used = new Set(placed.filter((s) => s.target !== 'track_end').map((s) => s.ownerId));
    const next = withOwners(board, [...keep, ...placed.map((s) => s.zone)], used, netId, settings);
    if (isOwnedPCB(board) && next !== board) {
      prepared.set(next, { basis: new WeakSet([board]), rules: rules ? { ...rules } : undefined });
      if (
        used.size &&
        !blocked &&
        !placed.some((s) => s.target === 'track_end') &&
        !keep.some((z) => z.teardrop) &&
        teardropInventory(next).owners === used.size
      )
        remember(
          next,
          {
            owners: new Map([...used].map((id) => [id, settings])),
            ids: new Set(placed.map((s) => s.zone.id)),
          },
          rules,
        );
    }
    const counts = {
      created: placed.length,
      removed: old.zones,
      enabled: used.size,
      covered,
      blocked,
      byTarget: Object.fromEntries(
        teardropTargets.map((t) => [t, placed.filter((s) => s.target === t).length]),
      ),
    };
    return { board: next, counts };
  }
  return { plan, finish };
}

export function preparePCBTeardrops(
  board: PCB,
  input: PCBTeardropInput,
  rules?: PCBFillRuleContext,
) {
  const { plan, finish } = planTeardrops(board, input, rules);
  return finish(plan && solveCopperFill(plan));
}

export async function preparePCBTeardropsAsync(
  board: PCB,
  input: PCBTeardropInput,
  rules: PCBFillRuleContext | undefined,
  calculate: PCBFillSolver | undefined,
  signal: AbortSignal,
) {
  signal.throwIfAborted();
  if (!calculate) return preparePCBTeardrops(board, input, rules);
  const basis = ownProjectData(board, undefined, MAX_NATIVE_PCB_NODES);
  const { plan, finish } = planTeardrops(basis, input, rules && { ...rules });
  if (!plan) return finish();
  const contours = await calculate(
    {
      ...plan,
      board: ownProjectData(plan.board, basis, MAX_NATIVE_PCB_NODES),
      rules: plan.rules && { ...plan.rules },
    },
    signal,
  );
  signal.throwIfAborted();
  return finish(applyPCBFillContours(plan, contours));
}
