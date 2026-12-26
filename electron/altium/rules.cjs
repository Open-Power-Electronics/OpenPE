const { properties, yes, number } = require('./records.cjs');
const { mm } = require('./pcb-records.cjs');

// Rules6 prefixes the ordinary property block with a uint16 rule type.
function readRules(stream, rows) {
  if (!stream) return rows.filter((row) => /^(DXP)?Rule$/i.test(row.RECORD));
  const bytes = stream('Rules6/Data');
  const rules = [];
  for (let pos = 0; pos < (bytes?.length ?? 0);) {
    const type = bytes.readUInt16LE(pos),
      length = bytes.readUInt32LE(pos + 2);
    pos += 6;
    if (length > bytes.length - pos || rules.length >= 8192)
      throw new Error('Invalid AD rule data.');
    rules.push({ TYPEID: type, ...properties(bytes.subarray(pos, pos + length)) });
    pos += length;
  }
  const header = stream('Rules6/Header');
  if (header?.length >= 4 && header.readUInt32LE(0) !== rules.length)
    throw new Error('Incomplete AD design rules.');
  return rules;
}
const distance = (r, key) => (r?.[key] ? +number(mm(r[key])) : undefined);
const all = (scope) => !scope || /^all$/i.test(scope.trim());
function settingsFor(rules, ctx, settings) {
  const mapped = new Map();
  function mark(r, field, to) {
    if (!mapped.has(r)) mapped.set(r, []);
    if (!mapped.get(r).some((entry) => entry.field === field && entry.to === to))
      mapped.get(r).push({ field, to });
  }
  const enabled = rules
    .filter((r) => r.ENABLED == null || yes(r.ENABLED))
    .sort((a, b) => Number(a.PRIORITY || 0) - Number(b.PRIORITY || 0));
  const general = (kind) =>
    enabled.find((r) => r.RULEKIND === kind && all(r.SCOPE1EXPRESSION) && all(r.SCOPE2EXPRESSION));
  const limits = {},
    defaults = { name: 'Default' };
  function map(kind, field, target, key) {
    const r = general(kind),
      value = distance(r, field);
    if (value == null) return;
    target[key] = value;
    mark(r, field, key);
  }
  map('Clearance', 'GAP', limits, 'min_clearance');
  map('Width', 'MINLIMIT', limits, 'min_track_width');
  map('Width', 'PREFEREDWIDTH', defaults, 'track_width');
  map('HoleSize', 'MINLIMIT', limits, 'min_through_hole_diameter');
  map('RoutingVias', 'MINWIDTH', limits, 'min_via_diameter');
  map('RoutingVias', 'WIDTH', defaults, 'via_diameter');
  map('RoutingVias', 'HOLEWIDTH', defaults, 'via_drill');
  map('HoleToHoleClearance', 'GAP', limits, 'min_hole_to_hole');
  map('BoardOutlineClearance', 'GAP', limits, 'min_copper_edge_clearance');
  map('SilkToSilkClearance', 'SILKTOSILKCLEARANCE', limits, 'min_silk_clearance');
  map('DiffPairsRouting', 'MOSTFREQGAP', defaults, 'diff_pair_gap');
  map('DiffPairsRouting', 'PREFEREDWIDTH', defaults, 'diff_pair_width');
  if (Object.keys(limits).length) settings.board = { design_settings: { rules: limits } };
  if (limits.min_clearance !== undefined) defaults.clearance = limits.min_clearance;
  if (Object.keys(defaults).length > 1) {
    settings.net_settings = { classes: [defaults], meta: { version: 3 }, netclass_patterns: [] };
  }
  const bounds = {};
  map('ComponentClearance', 'GAP', bounds, 'clearanceMm');
  if (bounds.clearanceMm !== undefined)
    settings.text_variables = {
      OPENPE_COMPONENT_RULES: JSON.stringify({ version: 1, bounds, rules: [] }),
    };
  const setup = {};
  map('SolderMaskExpansion', 'EXPANSION', setup, 'pad_to_mask_clearance');
  map('PasteMaskExpansion', 'EXPANSION', setup, 'pad_to_paste_clearance');
  map('MinimumSolderMaskSliver', 'MINSOLDERMASKWIDTH', setup, 'solder_mask_min_width');
  function zoneParameters(poly, plane) {
    let clearance = limits.min_clearance;
    function parameter(rule, key) {
      const value = distance(rule, key);
      if (value !== undefined) mark(rule, key, 'zone');
      return value;
    }
    if (plane) clearance = parameter(general('PlaneClearance'), 'CLEARANCE') ?? clearance;
    else if (poly) {
      const raw = poly.NAME ?? '';
      const name =
        /^\d+(?:,\d+)+$/.test(raw) && raw.length <= 4096
          ? String.fromCharCode(...raw.split(',').map(Number))
          : raw;
      const rule = enabled.find((r) => {
        if (r.RULEKIND !== 'Clearance' || !all(r.SCOPE2EXPRESSION)) return false;
        const scope = r.SCOPE1EXPRESSION?.trim();
        const match = /^InNamedPolygon\('([^']+)'\)$/i.exec(scope);
        return all(scope) || /^InPolygon$/i.test(scope) || (!!match && match[1] === name);
      });
      clearance = parameter(rule, 'GAP') ?? clearance;
    }
    const connect = poly && general(plane ? 'PlaneConnect' : 'PolygonConnect');
    const style = plane ? 'PLANECONNECTSTYLE' : 'CONNECTSTYLE';
    if (connect?.[style]) mark(connect, style, 'zone');
    const connection =
      !poly || /^Direct/i.test(connect?.[style])
        ? 'yes'
        : /^NoConnect/i.test(connect?.[style])
          ? 'no'
          : '';
    const gap = parameter(connect, plane ? 'RELIEFAIRGAP' : 'AIRGAPWIDTH') ?? 0.3;
    const bridge = parameter(connect, 'RELIEFCONDUCTORWIDTH') ?? 0.3;
    return { clearance: clearance ?? 0.2, connection, gap, bridge };
  }
  function report() {
    ctx.stats.rules = rules.length;
    ctx.stats.mappedRules = mapped.size;
    // Preserve complete rule scopes, priorities and disabled rules separately
    // from active KiCad constraints. Only explicitly mapped fields are applied.
    return rules.map((rule) => ({ rule, mapped: mapped.get(rule) ?? [] }));
  }
  return { setup, zoneParameters, report };
}
module.exports = { readRules, settingsFor };
