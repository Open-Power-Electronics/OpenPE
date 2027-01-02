import type { GeometryBounds } from '@/lib/point-bounds';
import { memo, useMemo } from 'react';
import {
  CircuitBoard,
  ClipboardCheck,
  PaintBucket,
  SlidersHorizontal,
  SquareDashed,
} from 'lucide-react';
import PropertiesEmptyState, { propertyHints } from '../PropertiesEmptyState';
import type { ReactNode } from 'react';
import type { Circuit } from '@/lib/circuit';
import { isOwnedProjectNode } from '@/lib/project/immutable';
import {
  isNativePCBEdgeCutFill,
  isUnassignedSavedCopperZone,
  type PCB,
  type Pad,
  type Footprint,
  type BoardLayer,
} from '@/lib/pcb/board';
import { defaultPCBIslandAreaMin, maxPCBZonePriority } from '@/lib/pcb/zone-settings';
import { replacePCBGraphic } from '@/lib/pcb/layout';
import { pcbPadShapeLabel, pcbPadTypeLabel } from '@/lib/pcb/display';
import { padApertureLayers } from '@/lib/pcb/pad-role';
import {
  preparePCBZoneProperties,
  setPCBPadProperties,
  setPCBTrackEndpoints,
  setPCBViaProperties,
} from '@/lib/pcb/properties';
import { setPCBRectangleWidth, type PCBRectangle } from '@/lib/pcb/outline-resize';
import { pcbLockObject, type PCBLockTarget } from '@/lib/pcb/lock';
import { pcbViaCopperLayers, pcbViaHasTreatment } from '@/lib/pcb/native-via';
import type { CapabilityHost } from '@/api/capabilities';
import type { FootprintDetail } from '../library/LibraryChooser';
import ComponentProperties from '../parts/ComponentProperties';
import ComponentRules from '../parts/ComponentRules';
import type { StartComponentRuleTargetPick } from '../parts/component-rule-target';
import PartIdentity from '../parts/PartIdentity';
import FootprintIdentity from '../parts/FootprintIdentity';
import {
  PropertySelect as Select,
  type LayoutCommit,
  NumberField,
  OptionalNumberField,
  PropertyRow,
  PropertySection,
  PropertyGrid,
  PropertyToggle,
} from './LayoutPropertyFields';
import LayoutGraphicProperties from './LayoutGraphicProperties';
import { PropertyTab, PropertyTabs } from '../PropertyTabs';

// Layout supplies a stable edit callback only for internally owned inputs.
const FootprintProperties = memo(ComponentProperties);

type Props = {
  fileId?: string;
  projectSource?: string;
  getRevision?: () => number;
  onPickRuleTarget?: StartComponentRuleTargetPick;
  board: PCB;
  schematic: Circuit;
  active: boolean;
  resetKey: boolean;
  footprint?: Footprint;
  track?: PCB['tracks'][number];
  via?: PCB['vias'][number];
  graphic?: PCB['graphics'][number];
  graphicOwner?: Footprint;
  graphicDisplayText?: string;
  zone?: PCB['zones'][number];
  pad?: Pad;
  padOwner?: Footprint;
  rectangle: PCBRectangle | null;
  selectionCount: number;
  lockTargets: PCBLockTarget[];
  onLock: (locked: boolean) => void;
  showEmptyState?: boolean;
  actions?: ReactNode;
  snap: (value: number) => number;
  onCommit: (board: PCB) => LayoutCommit;
  onFootprint: (footprint: Footprint) => LayoutCommit;
  onEditFootprintText?: (board: PCB, schematic: Circuit, id: string, value: string) => boolean;
  capabilityHost?: CapabilityHost;
  onRequestSave?: (saveAs: boolean) => void;
  onSavePartProperties?: (
    schematicBasis: Circuit,
    partId: string,
    ref: string,
    value: string,
    fields: Record<string, string>,
    footprintDetail?: FootprintDetail,
  ) => boolean;
  onTrack: (changes: {
    netId?: string;
    layer?: PCB['layers'][number];
    width?: number;
    locked?: boolean;
  }) => LayoutCommit;
  onZone: (zone: PCB['zones'][number]) => LayoutCommit;
  onRectangle: (bounds: GeometryBounds) => LayoutCommit;
  onError: (message: string) => void;
  onInspectFootprint: (id: string) => void;
};

/** Native object properties share the same retained field controls and transaction port. */
export default function LayoutProperties({
  board,
  schematic,
  active,
  resetKey,
  footprint,
  track,
  via,
  graphic,
  graphicOwner,
  graphicDisplayText,
  zone,
  pad,
  padOwner,
  rectangle,
  selectionCount,
  lockTargets,
  onLock,
  showEmptyState = true,
  actions,
  snap,
  onCommit,
  onFootprint,
  onEditFootprintText,
  capabilityHost,
  onRequestSave,
  onSavePartProperties,
  onTrack,
  onZone,
  onRectangle,
  onError,
  onInspectFootprint,
  fileId,
  projectSource,
  getRevision,
  onPickRuleTarget,
}: Props) {
  const field = { active, resetKey, onRequestSave };
  const locked =
    lockTargets.some((target) => pcbLockObject(board, target)?.locked) ||
    Boolean(pad && padOwner?.locked);
  const ownedNets = isOwnedProjectNode(board.nets) ? board.nets : null;
  const ownedLayers = isOwnedProjectNode(board.layers) ? board.layers : null;
  const retainedNetOptions = useMemo(
    () => ownedNets?.map((net) => ({ value: net.id, label: net.name })),
    [ownedNets],
  );
  const retainedLayerOptions = useMemo(
    () => ownedLayers?.map((value) => ({ value, label: value })),
    [ownedLayers],
  );
  // Caller data, including caller-frozen arrays, is prepared on every render.
  const netOptions =
    retainedNetOptions ?? board.nets.map((net) => ({ value: net.id, label: net.name }));
  const layerOptions =
    retainedLayerOptions ?? board.layers.map((value) => ({ value, label: value }));
  const netName = (id: string | null) =>
    board.nets.find((net) => net.id === id)?.name ?? 'Unconnected';
  const attempt = (create: () => PCB) => {
    try {
      return onCommit(create());
    } catch (error) {
      onError((error as Error).message);
      return false;
    }
  };
  const padChange = (changes: Parameters<typeof setPCBPadProperties>[2]) =>
    pad ? attempt(() => setPCBPadProperties(board, pad.id, changes)) : false;
  const circularPadSize = pad?.shape === 'circle' || pad?.customAnchor === 'circle';
  const fixedVia = Boolean(
    via &&
    (via.span ||
      via.backdrills ||
      via.padstack ||
      via.removeUnusedLayers ||
      via.startEndOnly ||
      !via.netId ||
      pcbViaHasTreatment(via.treatment)),
  );
  const viaChange = (changes: Partial<PCB['vias'][number]>) =>
    via ? onCommit(setPCBViaProperties(board, via.id, changes)) : false;
  const endpoint = (end: 'start' | 'end', axis: 'x' | 'y', value: number) =>
    track
      ? attempt(() =>
          setPCBTrackEndpoints(board, track.id, { [end]: { ...track[end], [axis]: value } }),
        )
      : false;
  const graphicLayers: BoardLayer[] = [
    ...board.layers,
    'F.SilkS',
    'B.SilkS',
    'F.Fab',
    'B.Fab',
    'F.CrtYd',
    'B.CrtYd',
    'F.Mask',
    'B.Mask',
    'F.Paste',
    'B.Paste',
    'F.Adhes',
    'B.Adhes',
    'Edge.Cuts',
    'Dwgs.User',
    'Cmts.User',
    'Eco1.User',
    'Eco2.User',
    'Margin',
    'User.1',
    'User.2',
    'User.3',
    'User.4',
  ];
  const lockControl = lockTargets.length > 0 && (
    <div className="layout-properties-lock">
      <PropertyToggle
        label="Locked"
        active={active}
        disabled={Boolean(pad && padOwner?.locked)}
        checked={locked}
        onChange={onLock}
      />
    </div>
  );
  const part = footprint && schematic.parts.find((part) => part.id === footprint.symbolId);
  const rectangleFields = rectangle && (
    <>
      {!rectangle.zoneId && !graphic && (
        <NumberField
          {...field}
          label="Line width (mm)"
          value={board.graphics.find((item) => rectangle.ids.includes(item.id))!.width}
          min={0.0001}
          max={1000}
          onCommit={(width) => attempt(() => setPCBRectangleWidth(board, rectangle, width))}
        />
      )}
      <PropertyGrid>
        <NumberField
          {...field}
          label="X (mm)"
          value={rectangle.bounds.minX}
          normalize={snap}
          onCommit={(x) =>
            onRectangle({
              ...rectangle.bounds,
              minX: x,
              maxX: x + rectangle.bounds.maxX - rectangle.bounds.minX,
            })
          }
        />
        <NumberField
          {...field}
          label="Y (mm)"
          value={rectangle.bounds.minY}
          normalize={snap}
          onCommit={(y) =>
            onRectangle({
              ...rectangle.bounds,
              minY: y,
              maxY: y + rectangle.bounds.maxY - rectangle.bounds.minY,
            })
          }
        />
      </PropertyGrid>
      <PropertyGrid>
        <NumberField
          {...field}
          label="Width (mm)"
          value={rectangle.bounds.maxX - rectangle.bounds.minX}
          min={0.001}
          max={200000}
          onCommit={(width) =>
            onRectangle({ ...rectangle.bounds, maxX: rectangle.bounds.minX + width })
          }
        />
        <NumberField
          {...field}
          label="Height (mm)"
          value={rectangle.bounds.maxY - rectangle.bounds.minY}
          min={0.001}
          max={200000}
          onCommit={(height) =>
            onRectangle({ ...rectangle.bounds, maxY: rectangle.bounds.minY + height })
          }
        />
      </PropertyGrid>
    </>
  );
  return (
    <>
      {footprint && !pad ? (
        part ? (
          <PartIdentity
            part={part}
            library={schematic.libraries[part.libId]}
            actions={lockControl}
          />
        ) : (
          <FootprintIdentity footprint={footprint} actions={lockControl} />
        )
      ) : lockTargets.length > 0 ? (
        <div className="layout-properties-heading layout-property-section-title">
          <h3>
            {pad
              ? `Pad ${pad.number || '—'}`
              : track
                ? 'Track'
                : via
                  ? 'Via'
                  : zone
                    ? zone.keepout
                      ? 'Rule area'
                      : 'Copper zone'
                    : graphic
                      ? graphic.kind === 'text'
                        ? graphicOwner
                          ? 'Footprint text'
                          : 'Text'
                        : graphic.kind === 'dimension'
                          ? 'Dimension'
                          : 'Graphic'
                      : rectangle
                        ? 'Board outline'
                        : 'Selection'}
          </h3>
          {lockControl}
        </div>
      ) : null}
      <fieldset className="layout-properties-fields">
        {pad && padOwner ? (
          <PropertyTabs locked={locked}>
            <PropertyTab label="General" icon={SlidersHorizontal}>
              <PropertySection title={`Pad ${pad.number || '—'}`} showTitle={false}>
                <PropertyRow
                  label="Footprint"
                  value={
                    schematic.parts.find((part) => part.id === padOwner.symbolId)?.ref ??
                    padOwner.reference ??
                    padOwner.libraryId
                  }
                />
                <PropertyRow label="Type" value={pcbPadTypeLabel(pad)} />
                {!padApertureLayers(pad) && (
                  <PropertyRow
                    label="Net"
                    value={netName(pad.netId)}
                    description="Pad nets follow the schematic pin connections."
                  />
                )}
                <button
                  className="secondary layout-owner-action"
                  onClick={() => onInspectFootprint(padOwner.id)}
                  disabled={!active}
                >
                  Footprint properties
                </button>
              </PropertySection>
              <PropertySection title="Geometry" showTitle={false}>
                <Select
                  active={active && !pad.outline}
                  label="Pad shape"
                  displayLabel="Shape"
                  value={pad.shape}
                  options={(pad.outline
                    ? (['custom'] as const)
                    : (['rect', 'circle', 'oval', 'roundrect', 'trapezoid'] as const)
                  ).map((value) => ({
                    value,
                    label: pcbPadShapeLabel(value),
                  }))}
                  onChange={(shape) => padChange({ shape: shape as Pad['shape'] })}
                />
                <PropertyGrid columns={3}>
                  <NumberField
                    {...field}
                    label="X (mm)"
                    accessibleLabel="Pad X (mm)"
                    value={pad.x}
                    onCommit={(x) => padChange({ x })}
                  />
                  <NumberField
                    {...field}
                    label="Y (mm)"
                    accessibleLabel="Pad Y (mm)"
                    value={pad.y}
                    onCommit={(y) => padChange({ y })}
                  />
                  <NumberField
                    {...field}
                    label="Rotation (°)"
                    accessibleLabel="Pad rotation (°)"
                    value={pad.rotation}
                    min={-360}
                    max={360}
                    onCommit={(rotation) => padChange({ rotation })}
                  />
                </PropertyGrid>
                <PropertyGrid columns={!circularPadSize && pad.type !== 'smd' ? 3 : 2}>
                  <NumberField
                    {...field}
                    label={
                      pad.customAnchor === 'circle'
                        ? 'Anchor diameter (mm)'
                        : pad.outline
                          ? 'Anchor width (mm)'
                          : 'Width (mm)'
                    }
                    accessibleLabel={
                      pad.customAnchor === 'circle'
                        ? 'Pad anchor diameter (mm)'
                        : pad.outline
                          ? 'Pad anchor width (mm)'
                          : 'Pad width (mm)'
                    }
                    value={pad.size.x}
                    min={pad.customAnchor === 'circle' ? 0.000001 : 0.0001}
                    max={1000}
                    decimalPlaces={pad.customAnchor === 'circle' ? 6 : 2}
                    onCommit={(x) => padChange({ size: { ...pad.size, x } })}
                  />
                  {!circularPadSize && (
                    <NumberField
                      {...field}
                      label={pad.outline ? 'Anchor height (mm)' : 'Height (mm)'}
                      accessibleLabel={pad.outline ? 'Pad anchor height (mm)' : 'Pad height (mm)'}
                      value={pad.size.y}
                      min={0.0001}
                      max={1000}
                      onCommit={(y) => padChange({ size: { ...pad.size, y } })}
                    />
                  )}
                  {pad.type !== 'smd' && (
                    <NumberField
                      {...field}
                      label={pad.drillSlot ? 'Slot width (mm)' : 'Drill (mm)'}
                      accessibleLabel={pad.drillSlot ? 'Pad slot width (mm)' : 'Pad drill (mm)'}
                      value={pad.drill!}
                      min={0.0001}
                      max={
                        pad.type === 'thru_hole' && !pad.outline
                          ? Math.min(pad.size.x, pad.size.y) - 0.0001
                          : 1000
                      }
                      onCommit={(drill) => padChange({ drill })}
                    />
                  )}
                  {pad.drillSlot && (
                    <NumberField
                      {...field}
                      label="Slot length (mm)"
                      accessibleLabel="Pad slot length (mm)"
                      value={pad.drillSlot.length}
                      min={0.0001}
                      max={1000}
                      onCommit={(length) => padChange({ drillSlot: { ...pad.drillSlot!, length } })}
                    />
                  )}
                </PropertyGrid>
                {pad.shape === 'trapezoid' && (
                  <PropertyGrid columns={2}>
                    <NumberField
                      {...field}
                      label="Delta X (mm)"
                      value={pad.trapezoidDelta?.x ?? 0}
                      onCommit={(x) =>
                        padChange({ trapezoidDelta: { x, y: pad.trapezoidDelta?.y ?? 0 } })
                      }
                    />
                    <NumberField
                      {...field}
                      label="Delta Y (mm)"
                      value={pad.trapezoidDelta?.y ?? 0}
                      onCommit={(y) =>
                        padChange({ trapezoidDelta: { x: pad.trapezoidDelta?.x ?? 0, y } })
                      }
                    />
                  </PropertyGrid>
                )}
                {pad.drillSlot && (
                  <Select
                    active={active}
                    label="Slot axis"
                    value={pad.drillSlot.axis}
                    options={[
                      { value: 'x', label: 'Pad X' },
                      { value: 'y', label: 'Pad Y' },
                    ]}
                    onChange={(axis) =>
                      padChange({ drillSlot: { ...pad.drillSlot!, axis: axis as 'x' | 'y' } })
                    }
                  />
                )}
              </PropertySection>
            </PropertyTab>
            <PropertyTab label="Rule" icon={ClipboardCheck}>
              {(selected) => (
                <ComponentRules
                  key={pad.id}
                  padId={pad.id}
                  host={capabilityHost}
                  active={active && selected}
                  locked={locked}
                  getRevision={getRevision}
                  onPickTarget={onPickRuleTarget}
                  onRequestSave={onRequestSave}
                />
              )}
            </PropertyTab>
            {pad.shape === 'roundrect' && (
              <PropertyTab label="Corners" icon={SquareDashed}>
                <NumberField
                  {...field}
                  label="Corner radius ratio"
                  value={pad.roundrectRatio ?? 0.25}
                  min={0}
                  max={0.5}
                  onCommit={(roundrectRatio) => padChange({ roundrectRatio })}
                />
                <OptionalNumberField
                  {...field}
                  label="Chamfer ratio"
                  value={pad.chamferRatio}
                  min={0}
                  max={0.5}
                  onCommit={(chamferRatio) => padChange({ chamferRatio })}
                />
                {(['top_left', 'top_right', 'bottom_left', 'bottom_right'] as const).map(
                  (corner) => (
                    <PropertyToggle
                      key={corner}
                      active={active}
                      label={`Chamfer ${corner.replace('_', ' ')}`}
                      checked={pad.chamfer?.includes(corner) ?? false}
                      onChange={(checked) => {
                        const chamfer = checked
                          ? [...(pad.chamfer ?? []), corner]
                          : (pad.chamfer ?? []).filter((value) => value !== corner);
                        padChange({ chamfer: chamfer.length ? chamfer : undefined });
                      }}
                    />
                  ),
                )}
              </PropertyTab>
            )}
          </PropertyTabs>
        ) : (
          <>
            {selectionCount > 1 && !rectangle && (
              <PropertyTabs locked={locked} action={actions}>
                <PropertyTab label="General" icon={SlidersHorizontal}>
                  <PropertySection title="Selection" showTitle={false}>
                    <PropertyRow label="Items" value={selectionCount} />
                  </PropertySection>
                </PropertyTab>
              </PropertyTabs>
            )}
            {footprint && (
              <FootprintProperties
                showIdentity={false}
                tabAction={actions}
                footprint={footprint}
                schematic={schematic}
                active={active}
                locked={locked}
                resetKey={resetKey}
                snap={snap}
                onFootprint={onFootprint}
                capabilityHost={capabilityHost}
                onRequestSave={onRequestSave}
                onSavePartProperties={onSavePartProperties}
                fileId={fileId}
                projectSource={projectSource}
                getRevision={getRevision}
                onPickRuleTarget={onPickRuleTarget}
              />
            )}
            {track && (
              <PropertyTabs locked={locked} action={actions}>
                <PropertyTab label="General" icon={SlidersHorizontal}>
                  <PropertySection title="Track" showTitle={false}>
                    {track.maskLayer && (
                      <PropertyRow
                        label="Mask opening"
                        value={track.maskLayer}
                        description={
                          track.solderMaskMargin === undefined
                            ? 'Margin follows KiCad board settings.'
                            : `Local margin ${track.solderMaskMargin} mm`
                        }
                      />
                    )}
                    <Select
                      active={active}
                      label="Track net"
                      displayLabel="Net"
                      disabled={track.locked}
                      value={track.netId}
                      options={netOptions}
                      onChange={(netId) => onTrack({ netId })}
                    />
                    <Select
                      active={active}
                      label="Track layer"
                      displayLabel="Layer"
                      disabled={track.locked}
                      value={track.layer}
                      options={layerOptions}
                      onChange={(layer) => onTrack({ layer: layer as PCB['layers'][number] })}
                    />
                  </PropertySection>
                  <PropertySection title="Geometry" showTitle={false}>
                    <NumberField
                      {...field}
                      label="Width (mm)"
                      disabled={track.locked}
                      value={track.width}
                      min={0.0001}
                      max={1000}
                      onCommit={(width) => onTrack({ width })}
                    />
                  </PropertySection>
                  {(['start', 'end'] as const).map((end) => (
                    <PropertyGrid key={end}>
                      {(['x', 'y'] as const).map((axis) => (
                        <NumberField
                          {...field}
                          key={`${end}-${axis}`}
                          disabled={track.locked}
                          label={`${end === 'start' ? 'Start' : 'End'} ${axis.toUpperCase()} (mm)`}
                          value={track[end][axis]}
                          normalize={snap}
                          onCommit={(value) => endpoint(end, axis, value)}
                        />
                      ))}
                    </PropertyGrid>
                  ))}
                </PropertyTab>
              </PropertyTabs>
            )}
            {via && (
              <PropertyTabs locked={locked} action={actions}>
                <PropertyTab label="General" icon={SlidersHorizontal}>
                  <PropertySection title="Via" showTitle={false}>
                    {via.span && (
                      <PropertyRow
                        label="Type"
                        value={`${via.span.kind[0].toUpperCase()}${via.span.kind.slice(1)}`}
                      />
                    )}
                    <PropertyRow
                      label="Copper layers"
                      value={pcbViaCopperLayers(board.layers, via).join(', ')}
                    />
                    {via.backdrills &&
                      Object.entries(via.backdrills).map(([slot, drill]) => (
                        <PropertyRow
                          key={slot}
                          label={slot === 'secondary' ? 'Backdrill' : 'Tertiary drill'}
                          value={`${drill.start} → ${drill.end} · ${drill.diameter} mm`}
                        />
                      ))}
                    {via.treatment?.filling && <PropertyRow label="Filling" value="Filled" />}
                    {via.startEndOnly && (
                      <PropertyRow label="Copper rings" value="Start and end layers only" />
                    )}
                    {via.removeUnusedLayers && (
                      <PropertyRow
                        label="Unused copper rings"
                        value="Removed"
                        description="Layout displays the native end rings and saved zone connections."
                      />
                    )}
                    {fixedVia ? (
                      <PropertyRow label="Net" value={netName(via.netId)} />
                    ) : (
                      <Select
                        active={active}
                        label="Via net"
                        displayLabel="Net"
                        value={via.netId}
                        options={netOptions}
                        onChange={(netId) => viaChange({ netId })}
                      />
                    )}
                  </PropertySection>
                  <PropertySection title="Geometry" showTitle={false}>
                    <PropertyGrid>
                      <NumberField
                        {...field}
                        label="X (mm)"
                        disabled={fixedVia}
                        value={via.x}
                        normalize={snap}
                        onCommit={(x) => viaChange({ x })}
                      />
                      <NumberField
                        {...field}
                        label="Y (mm)"
                        disabled={fixedVia}
                        value={via.y}
                        normalize={snap}
                        onCommit={(y) => viaChange({ y })}
                      />
                    </PropertyGrid>
                    <PropertyGrid>
                      <NumberField
                        {...field}
                        label="Diameter (mm)"
                        disabled={fixedVia}
                        value={via.diameter}
                        min={via.drill + 0.0001}
                        max={1000}
                        onCommit={(diameter) => viaChange({ diameter })}
                      />
                      <NumberField
                        {...field}
                        label="Drill (mm)"
                        disabled={fixedVia}
                        value={via.drill}
                        min={0.0001}
                        max={via.diameter - 0.0001}
                        onCommit={(drill) => viaChange({ drill })}
                      />
                    </PropertyGrid>
                  </PropertySection>
                </PropertyTab>
              </PropertyTabs>
            )}
            {zone && isNativePCBEdgeCutFill(zone) && (
              <PropertyTabs locked={locked}>
                <PropertyTab label="General" icon={SlidersHorizontal}>
                  <PropertyRow
                    label="Zone layer"
                    value={zone.layer}
                    description="Edit the saved outline and fill in Source."
                  />
                </PropertyTab>
              </PropertyTabs>
            )}
            {zone?.teardrop && (
              <PropertyTabs locked={locked}>
                <PropertyTab label="General" icon={SlidersHorizontal}>
                  <PropertyRow
                    label="Teardrop"
                    value={zone.teardrop === 'padvia' ? 'Pad or via' : 'Track end'}
                    description="Use Teardrops to replace or remove generated copper."
                  />
                  <PropertyRow label="Net" value={netName(zone.netId)} />
                  <PropertyRow label="Layer" value={zone.layer} />
                </PropertyTab>
              </PropertyTabs>
            )}
            {zone && !zone.teardrop && !isNativePCBEdgeCutFill(zone) && (
              <PropertyTabs locked={locked} action={actions}>
                <PropertyTab label="General" icon={SlidersHorizontal}>
                  <PropertySection
                    title={zone.keepout ? 'Rule area' : 'Copper zone'}
                    showTitle={false}
                  >
                    {zone.nativePlacement && (
                      <PropertyRow
                        label={
                          zone.nativePlacement.sourceKind === 'sheetname'
                            ? 'Placement sheet'
                            : zone.nativePlacement.sourceKind === 'component_class'
                              ? 'Placement component class'
                              : 'Placement group'
                        }
                        value={zone.nativePlacement.sourceName}
                        description="Edit this placement source in Source and repeat the layout in KiCad."
                      />
                    )}
                    {!zone.keepout && (
                      <Select
                        active={active}
                        label="Zone net"
                        value={zone.netId ?? ''}
                        options={[{ value: '', label: 'Unassigned' }, ...netOptions]}
                        onChange={(netId) => onZone({ ...zone, netId: netId || null })}
                      />
                    )}
                    <Select
                      active={active}
                      label="Zone layer"
                      value={zone.layer}
                      options={
                        zone.keepout
                          ? graphicLayers.map((value) => ({ value, label: value }))
                          : layerOptions
                      }
                      onChange={(layer) => onZone({ ...zone, layer: layer as BoardLayer })}
                    />
                    {zone.keepout &&
                      (Object.keys(zone.keepout) as (keyof NonNullable<typeof zone.keepout>)[]).map(
                        (key) => (
                          <PropertyToggle
                            active={active}
                            key={key}
                            label={`Keep out ${key === 'copperpour' ? 'copper pours' : key}`}
                            checked={zone.keepout![key]}
                            onChange={(checked) =>
                              onZone({ ...zone, keepout: { ...zone.keepout!, [key]: checked } })
                            }
                          />
                        ),
                      )}
                  </PropertySection>
                  {zone.keepout && (
                    <NumberField
                      {...field}
                      label="Pour clearance (mm)"
                      value={zone.clearance}
                      min={0}
                      max={1000}
                      onCommit={(clearance) => onZone({ ...zone, clearance })}
                    />
                  )}
                  {Boolean(rectangle?.zoneId) && rectangleFields}
                </PropertyTab>
                {!zone.keepout && (
                  <PropertyTab label="Fill" icon={PaintBucket}>
                    {isUnassignedSavedCopperZone(zone) && (
                      <PropertyRow
                        label="Saved copper"
                        value="Unassigned"
                        description="Layout shows the saved contours. Refill requires KiCad."
                      />
                    )}
                    {zone.hatchFill && (
                      <PropertyRow
                        label="Fill pattern"
                        value="Hatched"
                        description="Native hatch settings and saved copper are retained. Refill requires KiCad."
                      />
                    )}
                    <PropertyGrid>
                      <NumberField
                        {...field}
                        label="Clearance (mm)"
                        value={zone.clearance}
                        min={0}
                        max={100}
                        onCommit={(clearance) => onZone({ ...zone, clearance })}
                      />
                      <NumberField
                        {...field}
                        label="Minimum width (mm)"
                        value={zone.minThickness}
                        min={0.0001}
                        max={100}
                        onCommit={(minThickness) => onZone({ ...zone, minThickness })}
                      />
                      <NumberField
                        {...field}
                        label="Thermal gap (mm)"
                        value={zone.thermalGap}
                        min={0}
                        max={100}
                        onCommit={(thermalGap) => onZone({ ...zone, thermalGap })}
                      />
                      <NumberField
                        {...field}
                        label="Thermal bridge (mm)"
                        value={zone.thermalBridge}
                        min={0.0001}
                        max={100}
                        onCommit={(thermalBridge) => onZone({ ...zone, thermalBridge })}
                      />
                      <NumberField
                        {...field}
                        label="Zone priority"
                        value={zone.priority ?? 0}
                        min={0}
                        max={maxPCBZonePriority}
                        step="1"
                        onCommit={(priority) => onZone({ ...zone, priority })}
                      />
                      <Select
                        active={active}
                        label="Pad connection"
                        value={zone.padConnection ?? 'thermal'}
                        options={[
                          { value: 'thermal', label: 'Thermal relief' },
                          { value: 'yes', label: 'Solid' },
                          { value: 'no', label: 'None' },
                          { value: 'thru_hole_only', label: 'Thermal relief for through-hole' },
                        ]}
                        onChange={(value) => {
                          try {
                            onZone(
                              preparePCBZoneProperties(zone, {
                                padConnection:
                                  value === 'thermal'
                                    ? undefined
                                    : (value as NonNullable<typeof zone.padConnection>),
                              }),
                            );
                          } catch (error) {
                            onError((error as Error).message);
                          }
                        }}
                      />
                      <Select
                        active={active}
                        label="Island removal"
                        className="layout-island-removal"
                        value={String(zone.islandRemovalMode ?? 0)}
                        options={[
                          { value: '0', label: 'Always' },
                          { value: '1', label: 'Never' },
                          { value: '2', label: 'Below area limit' },
                        ]}
                        onChange={(value) => onZone({ ...zone, islandRemovalMode: Number(value) })}
                      />
                      {zone.islandRemovalMode === 2 && (
                        <NumberField
                          {...field}
                          label="Minimum island area (mm²)"
                          value={zone.islandAreaMin ?? defaultPCBIslandAreaMin}
                          min={0}
                          max={maxPCBZonePriority / 1_000_000}
                          onCommit={(islandAreaMin) => onZone({ ...zone, islandAreaMin })}
                        />
                      )}
                    </PropertyGrid>
                  </PropertyTab>
                )}
              </PropertyTabs>
            )}
            {graphic && (
              <LayoutGraphicProperties
                actions={actions}
                graphic={graphic}
                active={active}
                onRequestSave={onRequestSave}
                locked={locked}
                resetKey={resetKey}
                snap={snap}
                layers={graphicLayers}
                geometry={!rectangle}
                fieldContent={
                  graphicOwner &&
                  (graphic.text?.property === 'Reference' || graphic.text?.property === 'Value')
                    ? {
                        value: graphicDisplayText ?? graphic.text.value,
                        onCommit: onEditFootprintText
                          ? (value) =>
                              active &&
                              !locked &&
                              onEditFootprintText(board, schematic, graphic.id, value)
                          : undefined,
                      }
                    : undefined
                }
                onCommit={(next) => {
                  try {
                    return onCommit(replacePCBGraphic(board, next));
                  } catch (error) {
                    onError((error as Error).message);
                    return false;
                  }
                }}
              />
            )}
            {rectangle &&
              !rectangle.zoneId &&
              (graphic ? (
                <PropertySection title="Board outline">
                  <fieldset className="layout-properties-fields" disabled={locked}>
                    {rectangleFields}
                  </fieldset>
                </PropertySection>
              ) : (
                <PropertyTabs locked={locked} action={actions}>
                  <PropertyTab label="General" icon={SlidersHorizontal}>
                    {rectangleFields}
                  </PropertyTab>
                </PropertyTabs>
              ))}

            {showEmptyState &&
              !selectionCount &&
              !footprint &&
              !track &&
              !via &&
              !graphic &&
              !zone && (
                <PropertiesEmptyState icon={CircuitBoard}>
                  {propertyHints.layout}
                </PropertiesEmptyState>
              )}
          </>
        )}
      </fieldset>
    </>
  );
}
