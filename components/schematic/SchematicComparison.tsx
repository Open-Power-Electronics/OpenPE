'use client';
import { memo, useMemo, useState, type RefObject } from 'react';
import SymbolGraphic from './SymbolGraphic';
import SchematicText from './SchematicText';
import Select from '../Select';
import { SchematicPageDrawing } from './SchematicThumbnail';
import { SchematicSheetCaptions, SchematicSheetPinMarks } from './SchematicSheetDrawing';
import { ComparisonPane, useComparisonView, type ComparisonProps } from '../project/ComparisonView';
import { projectSchematicPages } from '@/lib/kicad/project';
import {
  schematicSheetBlocks,
  schematicSheetPorts,
  type SheetPage,
} from '@/lib/schematic/hierarchy';
import type { Circuit } from '@/lib/circuit';
import { partTransform } from '@/lib/schematic/edit';
import {
  displayPartValue,
  extraSymbolAnnotations,
  symbolAnnotation,
  symbolUnits,
} from '@/lib/library/catalog';
import {
  schematicJunctionRadius,
  schematicWireWidth,
  visibleJunctions,
} from '@/lib/schematic/view';
import { schematicLabelArtwork } from './schematic-label';
import { compareSchematicVersions, type SchematicChange } from '@/lib/schematic/version-diff';
import { planMotion } from '../project/history-geometry';
import { useDrawingMotion } from '../project/useDrawingMotion';

type View = { x: number; y: number; width: number; height: number };
const initialView: View = { x: 0, y: 0, width: 100, height: 100 };
const emptyView: View = { x: -10, y: -10, width: 100, height: 100 };

const Drawing = memo(function Drawing({
  circuit: d,
  previous,
  changes,
  drawingRef,
  pages,
}: {
  circuit: Circuit;
  previous?: Circuit;
  changes: ReadonlyMap<string, SchematicChange>;
  drawingRef: RefObject<SVGGElement | null>;
  pages: readonly SheetPage[];
}) {
  const blocks = schematicSheetBlocks(d);
  const oldParts = new Map(previous?.parts.map((part) => [part.id, part]));
  return (
    <g ref={drawingRef}>
      <SchematicPageDrawing parentId={d.id} pages={pages} blocks={blocks} changes={changes} />
      {d.wires.map((wire) => (
        <g
          key={wire.id}
          data-compare-id={wire.id}
          data-change={changes.get(wire.id)}
          aria-label={`${changes.get(wire.id) ?? 'Unchanged'} wire`}
        >
          <line
            stroke="var(--wire)"
            strokeWidth={schematicWireWidth}
            strokeLinecap="square"
            x1={wire.a.x}
            y1={wire.a.y}
            x2={wire.b.x}
            y2={wire.b.y}
          />
        </g>
      ))}
      {d.parts.map((part) => {
        const library = d.libraries[part.libId];
        const reference = symbolAnnotation(part, library, 'Reference');
        const value = symbolAnnotation(part, library, 'Value');
        const ground = part.ref.startsWith('#');
        const oldPart = oldParts.get(part.id);
        return (
          <g
            key={part.id}
            data-compare-id={part.id}
            data-compare-part={part.id}
            data-change={changes.get(part.id)}
            aria-label={`${part.ref} · ${displayPartValue(part)}${changes.has(part.id) ? ` · ${changes.get(part.id)}` : ''}`}
          >
            <g transform={partTransform(part)}>
              <SymbolGraphic library={library} part={part} unit={part.unit} orientation={part} />
            </g>
            {!ground && (
              <text
                className="schematic-ref"
                x={reference?.x ?? part.x + 4}
                y={reference?.y ?? part.y - 1.8}
                textAnchor={reference?.anchor ?? 'start'}
              >
                {part.ref}
                {symbolUnits(library) > 1 ? String.fromCharCode(64 + (part.unit || 1)) : ''}
              </text>
            )}
            <text
              className="schematic-value"
              data-previous-value={
                oldPart && oldPart.value !== part.value ? displayPartValue(oldPart) : undefined
              }
              x={value?.x ?? part.x + 4}
              y={value?.y ?? part.y + 2}
              textAnchor={value?.anchor ?? 'start'}
            >
              {displayPartValue(part)}
            </text>
            {extraSymbolAnnotations(part).map((field) => (
              <text
                key={field.name}
                className="schematic-value schematic-field"
                x={field.x}
                y={field.y}
                textAnchor={field.anchor}
                transform={`rotate(${-field.rotation} ${field.x} ${field.y})`}
              >
                {field.text}
              </text>
            ))}
          </g>
        );
      })}
      {visibleJunctions(d).map((junction) => (
        <circle
          key={junction.id}
          data-compare-id={junction.id}
          data-change={changes.get(junction.id)}
          cx={junction.x}
          cy={junction.y}
          r={schematicJunctionRadius}
          fill="var(--wire)"
        />
      ))}
      {d.labels.map((label) => {
        const { rotation, elements } = schematicLabelArtwork(label);
        return (
          <g key={label.id} data-compare-id={label.id} data-change={changes.get(label.id)}>
            <g transform={`translate(${label.x} ${label.y}) rotate(${rotation})`}>{elements}</g>
          </g>
        );
      })}
      {(d.noConnects ?? []).map((n) => (
        <path
          key={n.id}
          data-compare-id={n.id}
          data-change={changes.get(n.id)}
          d={`M${n.x - 0.65} ${n.y - 0.65}l1.3 1.3m0 -1.3l-1.3 1.3`}
          stroke="var(--symbol)"
          strokeWidth="0.3"
        />
      ))}
      <SchematicText original={d.original} changeKinds={changes} />
      <SchematicSheetPinMarks blocks={blocks} changes={changes} />
      <SchematicSheetCaptions blocks={blocks} ports={schematicSheetPorts(d)} changes={changes} />
    </g>
  );
});

export default function SchematicComparison({
  active,
  split,
  motion,
  onReady,
  before: leftProject,
  after: rightProject,
  changedFiles,
  beforeLabel,
  afterLabel,
}: ComparisonProps & { changedFiles: ReadonlySet<string> }) {
  const before = useMemo(() => projectSchematicPages(leftProject), [leftProject]);
  const after = useMemo(() => projectSchematicPages(rightProject), [rightProject]);
  const options = useMemo(() => {
    const sheets = new Map<string, string>();
    for (const { circuit, name, parentId } of [...after.slice(1), ...before.slice(1)])
      if (!sheets.has(circuit.id)) sheets.set(circuit.id, parentId ? name : circuit.title);
    return [
      { value: '', label: 'Root' },
      ...Array.from(sheets, ([value, label]) => ({ value, label })),
    ];
  }, [before, after]);
  const [choice, setChoice] = useState<{ options: typeof options; sheet: string }>();
  // Follow the first affected native sheet. A manual selection holds for this
  // pair only. A shared file can have several distinct editor instances.
  const affected = [...after, ...before].find(
    (page) => page.fileName && changedFiles.has(page.fileName),
  );
  const sheetId =
    choice?.options === options ? choice.sheet : affected?.parentId ? affected.circuit.id : '';
  const left = sheetId
    ? before.find(({ circuit }) => circuit.id === sheetId)?.circuit
    : before[0].circuit;
  const right = sheetId
    ? after.find(({ circuit }) => circuit.id === sheetId)?.circuit
    : after[0].circuit;
  const changes = useMemo(() => compareSchematicVersions(left, right), [left, right]);
  const plan = useMemo(
    () => motion && planMotion(left, right, changes),
    [motion, left, right, changes],
  );
  const counts = { added: 0, removed: 0, changed: 0 };
  for (const change of changes.values()) counts[change]++;
  const { leftRef, rightRef, svgProps } = useComparisonView({
    active,
    split,
    before: left,
    after: right,
    initialView,
    emptyView,
    padding: 8,
    drawingId: right?.id ?? left?.id,
  });
  useDrawingMotion(rightRef, active, motion, plan, changes, onReady);
  return (
    <section className="schematic-comparison" data-split={split} aria-label="Schematic comparison">
      <div className="schematic-compare-header">
        {options.length > 1 && (
          <div className="schematic-compare-sheet">
            <Select
              label="Schematic sheet"
              value={sheetId}
              options={options}
              onChange={(sheet) => setChoice({ options, sheet })}
            />
          </div>
        )}
        {split && (
          <div className="compare-legend" aria-label="Schematic differences">
            {changes.size === 0 && <span>No schematic changes</span>}
            {Object.entries(counts).map(([kind, count]) =>
              count > 0 ? (
                <span key={kind} data-change={kind}>
                  {kind[0].toUpperCase() + kind.slice(1)} {count}
                </span>
              ) : null,
            )}
          </div>
        )}
      </div>
      <div className="schematic-compare-panes">
        {(
          [
            { circuit: left, label: beforeLabel, side: 'Before', ref: leftRef, pages: before },
            { circuit: right, label: afterLabel, side: 'After', ref: rightRef, pages: after },
          ] as const
        )
          .slice(split ? 0 : 1)
          .map(({ circuit, label, side, ref, pages }) => (
            <ComparisonPane key={side} side={side === 'Before' ? 'left' : 'right'}>
              <section
                className="schematic-compare-pane"
                aria-label={`${side} schematic`}
                aria-description={label}
              >
                {circuit ? (
                  <svg role="img" tabIndex={0} aria-label={side + ': ' + label} {...svgProps}>
                    <Drawing
                      circuit={circuit}
                      previous={plan ? left : undefined}
                      changes={changes}
                      drawingRef={ref}
                      pages={pages}
                    />
                  </svg>
                ) : (
                  <p className="schematic-compare-no-sheet">Sheet absent in this version</p>
                )}
              </section>
            </ComparisonPane>
          ))}
      </div>
    </section>
  );
}
