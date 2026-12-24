import type { Label } from '@/lib/circuit';
import { schematicLabelPose } from '@/lib/schematic-view';

// Keep native SVG children available to selection and tag paint.
export function schematicLabelArtwork(label: Pick<Label, 'text' | 'scope' | 'rotation'>) {
  const { rotation, x, y, anchor } = schematicLabelPose(label);
  const global = label.scope === 'global';
  // Inline names can sit on a through wire. Cover just the text, including
  // room for full-width glyphs when the monospace face needs a fallback.
  const padding = 0.35;
  const width = global
    ? Array.from(label.text).reduce((w, c) => w + (c.charCodeAt(0) < 128 ? 1 : 1.8), 0)
    : 0;
  return {
    rotation,
    elements: [
      global && (
        <rect
          key="backing"
          x={x - padding - (anchor === 'end' ? width : 0)}
          y={-1.1}
          width={width + 2 * padding}
          height={2.2}
          fill="var(--canvas)"
          stroke="none"
        />
      ),
      <text
        key="name"
        x={x}
        y={y}
        textAnchor={anchor}
        className={global ? 'net-label global-net-label' : 'net-label'}
      >
        {label.text}
      </text>,
      <circle key="anchor" r="0.5" fill="var(--wire)" />,
    ],
  };
}
