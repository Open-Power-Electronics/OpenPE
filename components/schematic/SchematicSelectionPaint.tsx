import { Children, cloneElement, isValidElement, type CSSProperties, type ReactNode } from 'react';

const colors = [
  'wire',
  'symbol',
  'symbol-physical',
  'symbol-virtual',
  'schematic-reference',
  'schematic-value',
  'schematic-field',
  'schematic-pin-name',
  'schematic-pin-number',
  'schematic-net-label',
  'schematic-global-label',
  'schematic-note',
];
const sources = Object.fromEntries(
  colors.map((color) => [`--selection-source-${color}`, `var(--${color})`]),
) as CSSProperties;
export const schematicSelectionTone = (color: string) =>
  `color-mix(in srgb, ${color}, var(--schematic-selection-tone) 75%)`;
const paint = Object.fromEntries(
  colors.map((color) => [
    `--${color}`,
    color === 'symbol' || color === 'symbol-physical'
      ? 'var(--schematic-selection-ink)'
      : schematicSelectionTone(`var(--selection-source-${color})`),
  ]),
) as CSSProperties;

function visualCopy(children: ReactNode): ReactNode {
  return Children.map(children, (child) => {
    if (!isValidElement<Record<string, unknown>>(child) || typeof child.type !== 'string')
      return child;
    return cloneElement(
      child,
      {
        id: undefined,
        'data-selection-id': undefined,
        'data-testid': undefined,
        onPointerDown: undefined,
        // Glyph classes can explicitly enable hit testing, overriding inheritance.
        style: { ...(child.props.style as CSSProperties | undefined), pointerEvents: 'none' },
      },
      visualCopy(child.props.children as ReactNode),
    );
  });
}

/** Strong selected paint without changing line geometry, body fills or exports. */
export default function SchematicSelectionPaint({
  selected,
  color,
  tagColor,
  children,
}: {
  selected: boolean;
  color?: string;
  tagColor?: string;
  children: ReactNode;
}) {
  const rgb = color?.match(/[\d.]+/g)?.map(Number);
  const neutral = rgb?.length === 3 && Math.max(...rgb) - Math.min(...rgb) < 24;
  return (
    <g style={{ ...sources, ...(color ? { '--schematic-custom-color': color } : {}) }}>
      {children}
      {tagColor && !selected && (
        <g
          data-export-exclude
          pointerEvents="none"
          aria-hidden="true"
          style={
            {
              '--symbol': tagColor,
              '--symbol-physical': tagColor,
              '--symbol-virtual': tagColor,
              '--wire': tagColor,
              '--schematic-net-label': tagColor,
              '--schematic-global-label': tagColor,
            } as CSSProperties
          }
        >
          {visualCopy(children)}
        </g>
      )}
      {selected && (
        <g
          data-selection-only
          pointerEvents="none"
          aria-hidden="true"
          style={{
            ...paint,
            ...(color
              ? {
                  '--schematic-custom-color': neutral
                    ? 'var(--schematic-selection-ink)'
                    : schematicSelectionTone(color),
                }
              : {}),
          }}
        >
          {visualCopy(children)}
        </g>
      )}
    </g>
  );
}
