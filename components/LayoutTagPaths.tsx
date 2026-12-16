import { useTagLayer } from './TagRouteKey';
import { tagOpacity, line, TagPlanes, TagTraceStrokes, tagRoutes } from './TagRoutes';
import { padInk } from './drawing/layout';
import type { Part } from '@/lib/circuit';
import type { CopperLayer, Footprint, Pad, PCB } from '@/lib/pcb';
import { padCopperLayers } from '@/lib/pcb-connectivity';
import { pcbLayerColor, type PCBDisplay } from '@/lib/pcb-display';
import { footprintPoint, padPosition, padRotation, type PCBBounds } from '@/lib/pcb-layout';
import { borrowPCBPadCopperContour, borrowPCBPadOutline } from '@/lib/pcb-pad-contour';
import { polygonPath } from '@/lib/pcb-polygons';
import type { PCBTagPaths } from '@/lib/pcb-tag-paths';
import { useLayoutTagAnalysis, type TagConnection } from './LayoutTagAnalysis';
import { PadDrillGraphic } from './PadDrillGraphic';
import PCBGraphic from './PCBGraphic';

function HighlightedPad({
  footprint,
  pad,
  layer,
  color,
}: {
  footprint: Footprint;
  pad: Pad;
  layer: CopperLayer;
  color: string;
}) {
  const d = polygonPath([borrowPCBPadCopperContour(footprint, pad)]);
  const at = pad.drill ? padPosition(footprint, pad) : null;
  return (
    <>
      <path d={d} fillRule="evenodd" fill={padInk(pad, layer)} />
      <path data-tag-overlay="" d={d} fillRule="evenodd" fill={color} opacity={tagOpacity} />
      {at && (
        <g transform={`translate(${at.x} ${at.y}) rotate(${-padRotation(footprint, pad)})`}>
          <PadDrillGraphic
            pad={pad}
            surface={layer === 'F.Cu' ? 'front' : layer === 'B.Cu' ? 'back' : undefined}
            fill="var(--pcb-hole)"
          />
        </g>
      )}
    </>
  );
}

export function LayoutTagDrawing({
  board,
  paths,
  focus,
  layers,
  hiddenNets,
  parts,
  colors,
  bounds,
}: {
  board: PCB;
  paths?: PCBTagPaths;
  focus?: TagConnection;
  layers: PCBDisplay;
  hiddenNets: ReadonlySet<string>;
  parts: ReadonlyMap<string, Part>;
  colors: ReadonlyMap<string, string>;
  bounds: ReadonlyMap<string, PCBBounds | null>;
}) {
  const layer = useTagLayer();
  const chosenLayer = useLayoutTagAnalysis() ? layer : undefined;
  const {
    contacts,
    viaColors,
    byLayer,
    connections: routes,
  } = tagRoutes(board, paths, { focus, layers, hiddenNets });
  const connections = routes.map(({ net: n, wires }) => {
    return (
      <g key={n.netId} data-tag-connection={n.name} stroke={n.color}>
        {wires.map((w, i) => (
          <g key={i} data-tag-airwire="">
            <path
              d={line(w.start, w.end)}
              stroke="var(--pcb-airwire-halo)"
              strokeWidth={0.38}
              strokeDasharray="0.68 0.65"
            />
            <path d={line(w.start, w.end)} strokeWidth={0.21} strokeDasharray="0.68 0.65" />
          </g>
        ))}
      </g>
    );
  });
  const visible = [...byLayer].reverse().filter(([, nets]) => nets.length);
  const emphasis = visible.some(([layer]) => layer === chosenLayer);
  if (emphasis) visible.sort(([a], [b]) => Number(a === chosenLayer) - Number(b === chosenLayer));
  const marked = board.footprints.flatMap((f) => {
    const color = f.symbolId && colors.get(f.symbolId);
    const b = bounds.get(f.id);
    if (!color || !b) return [];
    return [{ f, color, b, ref: parts.get(f.symbolId!)?.ref ?? f.reference }];
  });
  return (
    <g
      data-export-exclude
      data-tag-drawing=""
      pointerEvents="none"
      aria-hidden
      fill="none"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {visible.map(([layer, nets]) => {
        const dim = emphasis && chosenLayer !== layer;
        return (
          <g
            key={layer}
            data-tag-route-layer={layer}
            stroke={pcbLayerColor(layer)}
            opacity={dim ? 0.16 : undefined}
          >
            {layers.copper && <TagPlanes nets={nets} back={layer === 'B.Cu'} />}
            {nets.map(({ key, name, color, steps }) => (
              <g key={key} data-tag-connection={name} data-tag-color={color}>
                <TagTraceStrokes steps={steps} base />
                <g data-tag-overlay="" stroke={color} opacity={tagOpacity}>
                  <TagTraceStrokes steps={steps} />
                </g>
              </g>
            ))}
          </g>
        );
      })}
      {connections}
      {contacts.size > 0 &&
        board.footprints.map((f) => {
          if (f.symbolId && colors.has(f.symbolId)) return null;
          return f.pads.map((p) => {
            const color = contacts.get(p.id);
            const layer = padCopperLayers(board, f, p).find((l) => layers[l]);
            if (!color || !layer) return null;
            return (
              <g key={p.id} data-tag-pad={p.id}>
                <HighlightedPad footprint={f} pad={p} layer={layer} color={color} />
              </g>
            );
          });
        })}
      {marked.map(({ f, ref, b, color: tagColor }) => {
        const center = footprintPoint(f, { x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2 });
        const short = Math.min(b.maxX - b.minX, b.maxY - b.minY);
        const fontSize = Math.min(1.45, Math.max(0.82, short * 0.19));
        let labelX = center.x;
        if (f.pads.length === 2 && ref) {
          // Keep the text beside the part when its actual pad gap is too small.
          const halfWidth = fontSize * (ref.length * 0.35 + 0.15);
          let right = center.x;
          let crowded = false;
          for (const p of f.pads) {
            const at = padPosition(f, p);
            let dx = 0,
              dy = 0;
            for (const point of borrowPCBPadOutline(f, p).outer) {
              right = Math.max(right, point.x);
              dx = Math.max(dx, Math.abs(at.x - point.x));
              dy = Math.max(dy, Math.abs(at.y - point.y));
            }
            if (
              Math.abs(at.x - center.x) < dx + halfWidth &&
              Math.abs(at.y - center.y) < dy + fontSize * 0.6
            )
              crowded = true;
          }
          if (crowded) labelX = right + 0.4;
        }
        const artwork = f.graphics.filter(
          (g) =>
            layers[g.layer] &&
            g.kind !== 'text' &&
            g.kind !== 'dimension' &&
            /\.(Fab|SilkS)$/.test(g.layer),
        );
        const fab = artwork.filter((g) => g.layer.endsWith('.Fab'));
        return (
          <g key={f.id} data-component-tag={f.id} data-tag-color={tagColor}>
            <g transform={`translate(${f.x} ${f.y}) rotate(${-f.rotation})`}>
              {(fab.length ? fab : artwork).map((g) => (
                <PCBGraphic
                  key={g.id}
                  graphic={g}
                  color={tagColor}
                  width={Math.max(0.1, g.width)}
                />
              ))}
            </g>
            {f.pads.map((p) => {
              const color = contacts.get(p.id);
              if (!color) return null;
              const layer = padCopperLayers(board, f, p).find((l) => layers[l]);
              if (!layer) return null;
              const pos = padPosition(f, p);
              return (
                <g key={p.id} data-tag-pad={p.id}>
                  <HighlightedPad footprint={f} pad={p} layer={layer} color={color} />
                  {layers.padNumbers && (
                    <text
                      x={pos.x}
                      y={pos.y}
                      textAnchor="middle"
                      dominantBaseline="central"
                      fill="var(--pcb-pad-label)"
                      stroke="var(--pcb-hole)"
                      strokeWidth={0.075}
                      paintOrder="stroke"
                      fontWeight={650}
                      fontSize={Math.min(
                        0.75,
                        p.size.y * 0.52,
                        p.size.x / Math.max(1, p.number.length),
                      )}
                    >
                      {p.number}
                    </text>
                  )}
                </g>
              );
            })}
            <text
              x={labelX}
              y={center.y}
              textAnchor={labelX === center.x ? 'middle' : 'start'}
              dominantBaseline="central"
              fill="var(--text-strong)"
              stroke="var(--panel)"
              strokeWidth={0.21}
              paintOrder="stroke"
              fontWeight={650}
              fontSize={fontSize}
            >
              {ref}
            </text>
          </g>
        );
      })}
      {/* Keep the annulus and actual drill legible even for a via in a pad. */}
      {viaColors.size > 0 &&
        board.layers.some((layer) => layers[layer]) &&
        board.vias.map(
          (via) =>
            viaColors.has(via.id) && (
              <g key={via.id} data-tag-via={via.id}>
                <circle cx={via.x} cy={via.y} r={via.diameter / 2} fill="var(--pcb-through)" />
                <circle
                  data-tag-overlay=""
                  cx={via.x}
                  cy={via.y}
                  r={via.diameter / 2}
                  fill={viaColors.get(via.id)}
                  opacity={tagOpacity}
                />
                <circle
                  data-tag-drill={via.id}
                  cx={via.x}
                  cy={via.y}
                  r={via.drill / 2}
                  fill="var(--pcb-hole)"
                />
              </g>
            ),
        )}
    </g>
  );
}
