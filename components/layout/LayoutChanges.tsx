import { memo, type ReactNode } from 'react';
import { pcbBounds } from '@/lib/pcb/layout';
import type { PCB } from '@/lib/pcb/board';
import { pcbGraphicPath } from '@/lib/pcb/geometry';
import { pcbZoneOutlineDisplayPath } from '@/lib/pcb/polygons';
import type { LayoutChange } from '@/lib/pcb/version-diff';

/** Draw highlights above all copper and mask layers so inner tracks remain visible. */
export default memo(function LayoutChanges({
  board,
  changes,
}: {
  board: PCB;
  changes: ReadonlyMap<string, LayoutChange>;
}) {
  if (!changes.size) return null;
  const overlays: ReactNode[] = [];
  function mark(id: string, label: string, shape: ReactNode) {
    const change = changes.get(id);
    overlays.push(
      <g
        key={id}
        data-compare-id={id}
        data-change={change}
        aria-label={`${label} · ${change}`}
        className="layout-difference"
      >
        {shape}
      </g>,
    );
  }
  const empty = {
    ...board,
    footprints: [],
    tracks: [],
    arcTracks: [],
    graphics: [],
    vias: [],
    zones: [],
  };
  for (const part of board.footprints) {
    if (!changes.has(part.id)) continue;
    const body = part.graphics.filter(
      (graphic) => !['text', 'dimension'].includes(graphic.kind ?? ''),
    );
    const { minX, minY, maxX, maxY } = pcbBounds({
      ...empty,
      footprints: [{ ...part, graphics: body, referencePoints: [] }],
    });
    mark(
      part.id,
      part.reference ?? part.libraryId,
      <rect
        x={minX - 0.12}
        y={minY - 0.12}
        width={maxX - minX + 0.24}
        height={maxY - minY + 0.24}
        rx={0.18}
        fill="currentColor"
        fillOpacity={0.12}
      />,
    );
  }
  for (const track of board.tracks) {
    if (!changes.has(track.id)) continue;
    mark(track.id, 'Track', <path d={pcbGraphicPath(track)} />);
  }
  for (const arc of board.arcTracks ?? []) {
    if (!changes.has(arc.id)) continue;
    mark(arc.id, 'Arc track', <path d={pcbGraphicPath({ ...arc, kind: 'arc' })} />);
  }
  for (const via of board.vias) {
    if (!changes.has(via.id)) continue;
    mark(via.id, 'Via', <circle cx={via.x} cy={via.y} r={via.diameter / 2 + 0.2} />);
  }
  for (const zone of board.zones) {
    if (!changes.has(zone.id)) continue;
    mark(zone.id, 'Zone', <path d={pcbZoneOutlineDisplayPath(zone)} strokeDasharray="5 3" />);
  }
  for (const graphic of board.graphics) {
    if (!changes.has(graphic.id)) continue;
    const { minX, minY, maxX, maxY } = pcbBounds({ ...empty, graphics: [graphic] });
    mark(
      graphic.id,
      'Graphic',
      <rect x={minX - 0.25} y={minY - 0.25} width={maxX - minX + 0.5} height={maxY - minY + 0.5} />,
    );
  }
  return (
    <g className="layout-differences" pointerEvents="none">
      {overlays}
    </g>
  );
});
