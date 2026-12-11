import { memo, type ReactElement } from 'react';
import type { BoardLayer, CopperLayer, PCB } from '../../../lib/pcb';
import { pcbGraphicPath } from '../../../lib/pcb-geometry';
import { pcbViaLayerSections } from '../../../lib/pcb-padstack';
import type { PowerIntegrityResult } from '../domain/dc';

type Props = {
  board: PCB;
  conductors: PowerIntegrityResult['conductors'];
  paintLayerOrder: readonly BoardLayer[];
  hiddenNets: ReadonlySet<string>;
  dimInactive: boolean;
  activeLayer: BoardLayer;
};

export default memo(function PowerIntegrityOverlay({
  board,
  conductors,
  paintLayerOrder,
  hiddenNets,
  dimInactive,
  activeLayer,
}: Props) {
  const maximumCurrentA = conductors.reduce(
    (maximum, { currentA }) => Math.max(maximum, Math.abs(currentA)),
    0,
  );
  if (!maximumCurrentA) return null;

  const currents = new Map(conductors.map((conductor) => [conductor.id, conductor]));
  const drawingByLayer = new Map<BoardLayer, ReactElement[]>(
    paintLayerOrder.map((layer) => [layer, []]),
  );
  const opacity = (currentA: number) => Math.sqrt(Math.abs(currentA) / maximumCurrentA);
  for (const track of [...board.tracks, ...(board.arcTracks ?? [])]) {
    const drawing = drawingByLayer.get(track.layer);
    const current = currents.get(track.id);
    if (!drawing || !current?.currentA || current.kind !== 'track' || hiddenNets.has(track.netId))
      continue;
    drawing.push(
      <path
        key={track.id}
        data-power-integrity-conductor={track.id}
        d={pcbGraphicPath({ ...track, kind: 'mid' in track ? 'arc' : undefined })}
        strokeWidth={track.width * 0.55}
        strokeOpacity={opacity(current.currentA)}
      />,
    );
  }

  const paintRanks = new Map<BoardLayer, number>(
    paintLayerOrder.map((layer, index) => [layer, index]),
  );
  for (const via of board.vias) {
    const current = currents.get(via.id);
    if (!current?.currentA || current.kind !== 'via' || hiddenNets.has(via.netId)) continue;
    let ring: { layer: CopperLayer; diameter: number; drill: number } | undefined;
    let rank = -1;
    for (const section of pcbViaLayerSections(board.layers, via)) {
      const sectionRank = paintRanks.get(section.layer) ?? -1;
      if (sectionRank > rank && section.plated && section.diameter > section.drill) {
        rank = sectionRank;
        ring = section;
      }
    }
    if (!ring) continue;
    drawingByLayer
      .get(ring.layer)
      ?.push(
        <circle
          key={via.id}
          data-power-integrity-conductor={via.id}
          cx={via.x}
          cy={via.y}
          r={(ring.diameter + ring.drill) / 4}
          strokeWidth={(ring.diameter - ring.drill) / 4}
          strokeOpacity={opacity(current.currentA)}
        />,
      );
  }

  return (
    <g
      data-power-integrity-overlay
      data-annotation-overlay
      pointerEvents="none"
      aria-hidden="true"
      fill="none"
      stroke="var(--profile-accent)"
      strokeLinecap="round"
    >
      {[...drawingByLayer].map(([layer, drawing]) =>
        drawing.length ? (
          <g key={layer} opacity={dimInactive && layer !== activeLayer ? 0.25 : undefined}>
            {drawing}
          </g>
        ) : null,
      )}
    </g>
  );
});
