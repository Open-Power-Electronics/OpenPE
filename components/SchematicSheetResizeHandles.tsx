import type { PointerEvent } from 'react';
import type { SheetBlock } from '@/lib/schematic-hierarchy';
import {
  schematicSheetResizeDirections,
  type SchematicSheetResizeHandle,
} from '@/lib/schematic-sheet-resize';

const handles = Object.keys(schematicSheetResizeDirections) as SchematicSheetResizeHandle[];
const cursors = {
  nw: 'nwse-resize',
  n: 'ns-resize',
  ne: 'nesw-resize',
  e: 'ew-resize',
  se: 'nwse-resize',
  s: 'ns-resize',
  sw: 'nesw-resize',
  w: 'ew-resize',
} as const;

function hitSpan(direction: number, span: number, cornerInset: number, inside: number) {
  if (!direction) return { start: cornerInset - span / 2, length: span - 2 * cornerInset };
  // Keep the surrounding canvas available for starting a marquee.
  const outside = Math.min(2, span / 4);
  return { start: direction < 0 ? -outside : -inside, length: outside + inside };
}

export default function SchematicSheetResizeHandles({
  block,
  unitsPerPixel,
  blocked,
  onStart,
}: {
  block: SheetBlock;
  unitsPerPixel: number;
  blocked: boolean;
  onStart: (event: PointerEvent, handle: SchematicSheetResizeHandle) => void;
}) {
  const width = block.width / unitsPerPixel;
  const height = block.height / unitsPerPixel;
  const hitX = Math.min(5, width / 4);
  const hitY = Math.min(5, height / 4);
  const cornerX = Math.min(11, width / 4);
  const cornerY = Math.min(11, height / 4);
  return (
    <g
      data-export-exclude
      aria-hidden="true"
      transform={`translate(${block.x} ${block.y}) scale(${unitsPerPixel})`}
    >
      {handles.map((handle) => {
        const [horizontal, vertical] = schematicSheetResizeDirections[handle];
        const x = ((horizontal + 1) * width) / 2;
        const y = ((vertical + 1) * height) / 2;
        const corner = horizontal !== 0 && vertical !== 0;
        const horizontalHit = hitSpan(horizontal, width, cornerX, corner ? cornerX : hitX);
        const verticalHit = hitSpan(vertical, height, cornerY, corner ? cornerY : hitY);
        return (
          <g
            key={handle}
            data-schematic-sheet-resize-handle={handle}
            transform={`translate(${x} ${y})`}
            style={{ cursor: blocked ? 'not-allowed' : cursors[handle] }}
            onPointerDown={(event) => onStart(event, handle)}
          >
            <rect
              x={horizontalHit.start}
              y={verticalHit.start}
              width={horizontalHit.length}
              height={verticalHit.length}
              fill="transparent"
              stroke="none"
            />
          </g>
        );
      })}
    </g>
  );
}
