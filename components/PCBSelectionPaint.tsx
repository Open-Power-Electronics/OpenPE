import type { ReactNode } from 'react';

export function pcbDisplayInk(color: string, selected: boolean, locked = false) {
  const base = locked ? 'var(--pcb-locked)' : color;
  return selected ? `color-mix(in srgb, ${base}, var(--pcb-selection-tone) 55%)` : base;
}

export const inactiveNetOpacity = 0.2;

export const netOpacity = (
  netId: string | null,
  highlightNets: ReadonlySet<string>,
  selected = false,
) =>
  !selected && highlightNets.size && (!netId || !highlightNets.has(netId)) ? inactiveNetOpacity : 1;

/** Keep native layer paint for exports; lock and selection paint stay on the canvas. */
export default function PCBSelectionPaint({
  color,
  selected,
  locked = false,
  children,
}: {
  color: string;
  selected: boolean;
  locked?: boolean;
  children: (color: string, selection: boolean) => ReactNode;
}) {
  return (
    <>
      {children(color, false)}
      {locked && (
        <g data-layout-locked-paint data-export-exclude pointerEvents="none" aria-hidden="true">
          {children(pcbDisplayInk(color, false, true), true)}
        </g>
      )}
      {selected && (
        <g data-selection-only pointerEvents="none" aria-hidden="true">
          {children(pcbDisplayInk(color, true, locked), true)}
        </g>
      )}
    </>
  );
}
