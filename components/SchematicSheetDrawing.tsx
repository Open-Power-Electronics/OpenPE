import { memo, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import {
  nearestSchematicSheetEdge,
  schematicSheetNamePosition,
  type SheetBlock,
  type SheetPin,
} from '@/lib/schematic-hierarchy';
import { fieldId } from '@/lib/schematic-edit';
import type { SchematicChange } from '@/lib/schematic-version-diff';
import { SheetIcon } from './EditorIcons';
import SchematicSelectionPaint from './SchematicSelectionPaint';
import { schematicSymbolStrokeWidth } from './schematic-stroke';
import { pointerGuideStroke } from './pointer-guide-stroke';

const headingHeight = 3.2;
const headingInset = 1.2;
const titleStart = 3.95;
const titleFontSize = 1.7;
const headingIconSize = 2.1;
const headingIconGap = 0.65;
const minPreviewWidth = 24;
const minPreviewHeight = 16;
const previewInset = 0.15;
const pinRadius = 0.35;

export function schematicSheetHeadingCorners(blocks: readonly SheetBlock[]) {
  return blocks.flatMap((block) => {
    const position = schematicSheetNamePosition(block);
    const width = Array.from(block.name).length * titleFontSize;
    const left = block.nameAlignment === 'left'
      ? titleStart
      : block.nameAlignment === 'right' ? -width : -width / 2;
    return [
      { x: position.x + left - headingIconGap - headingIconSize, y: position.y - headingHeight / 2 },
      {
        x: position.x + left + width,
        y: position.y + headingHeight / 2,
      },
    ];
  });
}

function SheetHeading({
  block,
  selection,
  showGuide,
}: {
  block: SheetBlock;
  selection?: readonly string[];
  showGuide: boolean;
}) {
  const { x, y } = schematicSheetNamePosition(block);
  const top = y - headingHeight / 2;
  const id = fieldId(block.id, 'Sheetname');
  const selected = selection?.includes(id) || selection?.includes(block.id) || false;
  const label = useRef<SVGGElement>(null);
  const [labelBounds, setLabelBounds] = useState<DOMRect | null>(null);
  const anchor = block.nameAlignment === 'left' ? 'start' : block.nameAlignment === 'right' ? 'end' : 'middle';
  useLayoutEffect(() => {
    setLabelBounds(label.current?.getBBox() ?? null);
  }, [anchor, block.name]);
  const bounds = showGuide && labelBounds && {
    x: x + labelBounds.x,
    y: top + labelBounds.y,
    width: labelBounds.width,
    height: labelBounds.height,
  };
  const framePoint = { x: block.x + block.width / 2, y: block.y + block.height / 2 };
  const labelPoint = bounds && nearestSchematicSheetEdge(bounds, framePoint);
  return (
    <g
      className="schematic-sheet-heading"
      transform={`translate(${x} ${top})`}
      data-selection-id={selection ? block.id : undefined}
      pointerEvents={selection ? 'bounding-box' : 'none'}
    >
      {labelPoint && (
        <line
          data-export-exclude
          data-testid="field-owner-guide"
          x1={framePoint.x - x}
          y1={framePoint.y - top}
          x2={labelPoint.x - x}
          y2={labelPoint.y - top}
          stroke="var(--schematic-guide)"
          {...pointerGuideStroke}
          pointerEvents="none"
        />
      )}
      <g data-schematic-sheet-caption>
        <SheetIcon
          x={(labelBounds?.x ?? 0) - headingIconGap - headingIconSize}
          y={0.55}
          width={headingIconSize}
          height={headingIconSize}
        />
      </g>
      <g ref={label}>
        <SchematicSelectionPaint selected={selected}>
          <text
            data-selection-id={selection ? id : undefined}
            x={anchor === 'start' ? titleStart : 0}
            y={headingHeight / 2}
            dominantBaseline="central"
            textAnchor={anchor}
            fontSize={titleFontSize}
          >
            {block.name}
          </text>
        </SchematicSelectionPaint>
      </g>
    </g>
  );
}

function SheetTerminal({
  terminal,
  port = false,
  interactive = false,
  movable = false,
  selected = false,
  change,
}: {
  terminal: SheetPin;
  port?: boolean;
  interactive?: boolean;
  movable?: boolean;
  selected?: boolean;
  change?: SchematicChange;
}) {
  // The attachment coordinate is native. Only the caption is rotated on vertical edges.
  const angle = port ? (terminal.angle + 180) % 360 : terminal.angle;
  const reverse = angle === 0;
  const rotation = angle === 90 ? 90 : angle === 270 ? -90 : 0;
  return (
    <g
      transform={`translate(${terminal.x} ${terminal.y}) rotate(${rotation})`}
      className="schematic-sheet-terminal"
      data-change={change}
      data-schematic-sheet-pin={port ? undefined : terminal.id}
      data-schematic-sheet-port={port ? terminal.id : undefined}
      data-selection-id={movable || (port && interactive) ? terminal.id : undefined}
      data-selected={selected || undefined}
      style={movable ? { cursor: 'move' } : undefined}
      pointerEvents="none"
    >
      {port && (
        <SchematicSelectionPaint selected={selected}>
          <path
            d={`M0 0 L${reverse ? -2 : 2} -1.05 L${reverse ? -2 : 2} 1.05 Z`}
            strokeWidth=".24"
            fill="var(--canvas)"
            pointerEvents={interactive ? 'fill' : 'none'}
          />
        </SchematicSelectionPaint>
      )}
      <g data-schematic-sheet-caption={port ? undefined : true}>
        <SchematicSelectionPaint selected={selected}>
          <text
            pointerEvents={interactive ? 'bounding-box' : 'none'}
            x={(reverse ? -1 : 1) * (port ? 2.45 : headingInset)}
            {...(port ? { y: 0.48 } : { dominantBaseline: 'central' })}
            fontSize={port ? 1.55 : 1.45}
            textAnchor={reverse ? 'end' : 'start'}
          >
            {terminal.name}
          </text>
        </SchematicSelectionPaint>
      </g>
    </g>
  );
}

export function SchematicSheetPinMarks({
  blocks,
  selectedPinId,
  changes,
}: {
  blocks: readonly SheetBlock[];
  selectedPinId?: string;
  changes?: ReadonlyMap<string, SchematicChange>;
}) {
  return (
    <g className="schematic-sheets" pointerEvents="none" aria-hidden="true">
      {blocks.flatMap((block) =>
        block.pins.map((pin) => {
          const square = {
            x: pin.x - pinRadius,
            y: pin.y - pinRadius,
            width: pinRadius * 2,
            height: pinRadius * 2,
          };
          return (
            <g key={pin.id} data-change={changes?.get(block.id)}>
              <rect
                {...square}
                data-schematic-sheet-pin-mark={pin.id}
                fill="var(--sheet-pin-ink)"
              />
              {selectedPinId === pin.id && (
                <rect
                  {...square}
                  data-selection-only
                  data-schematic-sheet-pin-mark={pin.id}
                  fill="var(--schematic-selection-ink)"
                />
              )}
            </g>
          );
        }),
      )}
    </g>
  );
}

/** Place the pin hit areas above attached wire hit areas in Interaction. */
export function SchematicSheetPinHits({
  blocks,
  selectableIds,
}: {
  blocks: readonly SheetBlock[];
  selectableIds: ReadonlySet<string>;
}) {
  return (
    <g data-export-exclude aria-hidden="true">
      {blocks.filter(({ id }) => selectableIds.has(id)).flatMap((block) =>
        block.pins.map((pin) => (
          <rect
            key={pin.id}
            data-schematic-sheet-pin={pin.id}
            data-schematic-sheet-pin-owner={block.id}
            data-selection-id={pin.id}
            x={pin.x - pinRadius}
            y={pin.y - pinRadius}
            width={pinRadius * 2}
            height={pinRadius * 2}
            fill="transparent"
            stroke="transparent"
            strokeWidth={4}
            vectorEffect="non-scaling-stroke"
            pointerEvents="all"
            style={{ cursor: 'move' }}
          />
        )),
      )}
    </g>
  );
}

function SheetPreview({
  block,
  children,
}: {
  block: SheetBlock;
  children: ReactNode;
}) {
  const insetX = block.width * previewInset;
  const insetY = block.height * previewInset;
  return (
    <svg
      className="schematic-sheet-preview"
      data-schematic-sheet-preview
      data-export-exclude
      x={block.x + insetX}
      y={block.y + insetY}
      width={block.width - 2 * insetX}
      height={block.height - 2 * insetY}
      overflow="hidden"
      pointerEvents="none"
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  );
}

export function SchematicSheetDrawing({
  blocks,
  pixelsPerUnit,
  selection,
  onOpen,
  changes,
  renderPreview,
  renderResizeHandles,
}: {
  blocks: readonly SheetBlock[];
  pixelsPerUnit?: number;
  selection?: readonly string[];
  onOpen?: (id: string) => void;
  changes?: ReadonlyMap<string, SchematicChange>;
  renderPreview?: (id: string) => ReactNode;
  renderResizeHandles?: (block: SheetBlock) => ReactNode;
}) {
  const drawing = useRef<SVGGElement>(null);
  const [measuredScale, setMeasuredScale] = useState(0);
  // The editor supplies its live scale even during compositor zoom. Comparison
  // panes have independent SVG viewBoxes and need a measurement on resize.
  const measurePreview = pixelsPerUnit === undefined && Boolean(renderPreview && blocks.length);
  useLayoutEffect(() => {
    const surface = drawing.current?.ownerSVGElement;
    if (!measurePreview || !surface) return;
    const measure = () => {
      const matrix = surface.getScreenCTM();
      if (matrix)
        setMeasuredScale(Math.min(Math.hypot(matrix.a, matrix.b), Math.hypot(matrix.c, matrix.d)));
    };
    measure();
    const camera = new MutationObserver(measure);
    camera.observe(surface, { attributes: true, attributeFilter: ['viewBox'] });
    const resize = new ResizeObserver(measure);
    resize.observe(surface);
    return () => {
      camera.disconnect();
      resize.disconnect();
    };
  }, [measurePreview]);
  const previewScale = (1 - 2 * previewInset) * (pixelsPerUnit ?? measuredScale);
  return (
    <g ref={drawing} className="schematic-sheets">
      {blocks.map((block) => {
        const preview = renderPreview?.(block.id);
        const { x, y, width, height } = block;
        const frame = { x, y, width, height };
        const showPreview =
          Boolean(preview) &&
          width * previewScale >= minPreviewWidth &&
          height * previewScale >= minPreviewHeight;
        return (
          <g
            key={block.id}
            data-schematic-sheet-block={block.id}
            data-selection-id={selection ? block.id : undefined}
            data-selected={selection?.includes(block.id) || undefined}
            data-change={changes?.get(block.id)}
            role={onOpen ? 'button' : undefined}
            aria-label={onOpen ? `Open sheet ${block.name}` : undefined}
            tabIndex={onOpen ? 0 : undefined}
            onKeyDown={
              onOpen
                ? (event) => {
                    if (
                      event.nativeEvent.isComposing ||
                      event.nativeEvent.keyCode === 229 ||
                      event.repeat
                    )
                      return;
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault();
                      event.stopPropagation();
                      onOpen(block.id);
                    }
                  }
                : undefined
            }
          >
            <title>{block.name}</title>
            <rect className="schematic-sheet-frame" {...frame} />
            {(selection || onOpen) && (
              <rect
                {...frame}
                className="schematic-sheet-selection"
                data-selection-only
                aria-hidden="true"
                fill="none"
                stroke="var(--schematic-selection-ink)"
                strokeWidth={schematicSymbolStrokeWidth}
                pointerEvents="none"
              />
            )}
            {showPreview && <SheetPreview block={block}>{preview}</SheetPreview>}
            {renderResizeHandles?.(block)}
          </g>
        );
      })}
    </g>
  );
}

export const SchematicSheetCaptions = memo(function SchematicSheetCaptions({
  blocks,
  ports,
  selection,
  changes,
  pinMoveBlocks,
  selectablePorts,
  selectedPinId,
  nameGuideIds,
  showPins = true,
}: {
  blocks: readonly SheetBlock[];
  ports: readonly SheetPin[];
  selection?: readonly string[];
  changes?: ReadonlyMap<string, SchematicChange>;
  pinMoveBlocks?: ReadonlySet<string>;
  selectablePorts?: ReadonlySet<string>;
  selectedPinId?: string;
  nameGuideIds?: readonly string[];
  showPins?: boolean;
}) {
  return (
    <g className="schematic-sheets" pointerEvents="none">
      {blocks.map((block) => {
        const movable = pinMoveBlocks?.has(block.id);
        return (
          <g
            key={block.id}
            data-schematic-sheet-caption-owner={block.id}
            data-change={changes?.get(block.id)}
          >
            {showPins && block.pins.map((terminal) => (
              <SheetTerminal
                key={terminal.id}
                terminal={terminal}
                interactive={movable}
                movable={movable}
                selected={selectedPinId === terminal.id}
              />
            ))}
            <SheetHeading
              block={block}
              selection={selection}
              showGuide={nameGuideIds?.includes(fieldId(block.id, 'Sheetname')) ?? false}
            />
          </g>
        );
      })}
      {ports.map((terminal) => (
        <SheetTerminal
          key={terminal.id}
          terminal={terminal}
          port
          interactive={selectablePorts?.has(terminal.id)}
          selected={selection?.includes(terminal.id)}
          change={changes?.get(terminal.id)}
        />
      ))}
    </g>
  );
});
