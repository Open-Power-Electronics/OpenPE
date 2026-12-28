import { memo, useId, type ComponentProps } from 'react';
import type { Circuit } from '@/lib/circuit';
import { pinPositions } from '@/lib/circuit';
import { emptyBounds, includePoint } from '@/lib/point-bounds';
import { partTransform } from '@/lib/schematic/edit';
import SymbolGraphic from './SymbolGraphic';
import SchematicText from './SchematicText';
import { schematicTexts, schematicPolylines, schematicNoteBoxCorners } from '@/lib/schematic/text';
import { schematicImageCorners } from '@/lib/schematic/image';
import { visibleJunctions } from '@/lib/schematic/view';
import { partFields } from '@/lib/library/catalog';
import { symbolRole } from '@/lib/schematic/symbol-role';
import {
  schematicSheetBlocks,
  schematicSheetCorners,
  schematicSheetPorts,
  type SheetPage,
} from '@/lib/schematic/hierarchy';
import {
  SchematicSheetCaptions,
  SchematicSheetDrawing,
  SchematicSheetPinMarks,
  schematicSheetHeadingCorners,
} from './SchematicSheetDrawing';

export const SchematicPageDrawing = memo(function SchematicPageDrawing({
  parentId,
  pages,
  ...drawing
}: Omit<ComponentProps<typeof SchematicSheetDrawing>, 'renderPreview'> & {
  parentId: string;
  pages?: readonly SheetPage[];
}) {
  const childCircuits = new Map(
    pages
      ?.filter(({ parentId: id }) => id === parentId)
      .map(({ blockId, circuit }) => [blockId, circuit] as const),
  );
  return (
    <SchematicSheetDrawing
      {...drawing}
      renderPreview={(blockId) => {
        const circuit = childCircuits.get(blockId);
        return circuit && <SchematicThumbnail circuit={circuit} compact />;
      }}
    />
  );
});

const SchematicThumbnail = memo(function SchematicThumbnail({
  circuit: d,
  compact = false,
}: {
  circuit: Circuit;
  compact?: boolean;
}) {
  const instanceId = useId().replace(/[^\w-]/g, '');
  // Reuse artwork within each thumbnail and keep its drawing page-local.
  const graphics = new Map<string, { id: string; part: Circuit['parts'][number] }>();
  const graphicId = (part: Circuit['parts'][number]) => {
    const key = JSON.stringify([
      part.libId,
      part.unit,
      part.rotation,
      part.mirror,
      symbolRole(d.libraries[part.libId], part),
      partFields(part)['Sim.Device'],
    ]);
    if (!graphics.has(key)) graphics.set(key, { id: `${instanceId}-${graphics.size}`, part });
    return graphics.get(key)!.id;
  };
  const instances = d.parts.map((part) => ({ part, id: graphicId(part) }));
  const blocks = schematicSheetBlocks(d);
  const ports = compact ? [] : schematicSheetPorts(d);
  const bounds = emptyBounds();
  for (const part of d.parts) {
    includePoint(bounds, part);
    for (const pin of pinPositions(part, d.libraries[part.libId])) includePoint(bounds, pin);
  }
  for (const group of [
    schematicSheetCorners(blocks),
    schematicSheetHeadingCorners(blocks),
    schematicTexts(d.original),
    schematicNoteBoxCorners(d.original),
    schematicImageCorners(d.original),
  ])
    for (const point of group) includePoint(bounds, point);
  for (const line of schematicPolylines(d.original))
    for (const point of line.points) includePoint(bounds, point);
  // Port leads can extend past the circuit or disappear when an interface pin
  // is removed. Fit the stable drawing and use routes for wire-only sheets.
  if (!compact || bounds.minX === Infinity) {
    for (const { a, b } of d.wires) {
      includePoint(bounds, a);
      includePoint(bounds, b);
    }
    for (const label of d.labels) includePoint(bounds, label);
    for (const port of ports) includePoint(bounds, port);
  }
  if (bounds.minX === Infinity) includePoint(bounds, { x: 0, y: 0 });
  const { minX, minY, maxX, maxY } = bounds;
  const spanX = maxX - minX;
  const spanY = maxY - minY;
  const pad = compact ? Math.max(3, Math.max(spanX, spanY) * 0.12) : 10;
  return (
    <svg viewBox={`${minX - pad} ${minY - pad} ${spanX + 2 * pad} ${spanY + 2 * pad}`}>
      <defs>
        {[...graphics.values()].map(({ id, part }) => (
          <g key={id} id={id}>
            <SymbolGraphic
              library={d.libraries[part.libId]}
              part={part}
              unit={part.unit}
              orientation={part}
              showPinNames={false}
              showPinNumbers={false}
            />
          </g>
        ))}
      </defs>
      <SchematicSheetDrawing blocks={blocks} />
      <path
        stroke="var(--wire)"
        strokeWidth="0.5"
        strokeLinecap="square"
        fill="none"
        d={d.wires.map((wire) => `M${wire.a.x} ${wire.a.y}L${wire.b.x} ${wire.b.y}`).join(' ')}
      />
      {instances.map(({ part, id }) => (
        <use key={part.id} href={`#${id}`} transform={partTransform(part)} />
      ))}
      {visibleJunctions(d).map((j) => (
        <circle key={j.id} cx={j.x} cy={j.y} r="0.65" fill="var(--wire)" />
      ))}
      {!compact && <SchematicSheetPinMarks blocks={blocks} />}
      <SchematicText original={d.original} />
      <g fill="var(--schematic-net-label)" fontSize="2" fontFamily="var(--ui-font)">
        {d.labels.map((l) => (
          <text key={l.id} x={l.x} y={l.y - 1.5}>
            {l.text}
          </text>
        ))}
      </g>
      <SchematicSheetCaptions blocks={blocks} ports={ports} showPins={!compact} />
    </svg>
  );
});

export default SchematicThumbnail;
