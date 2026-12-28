'use client';

import { PadDrillGraphic } from '../layout/PadDrillGraphic';
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { FootprintDrawing } from '@/lib/footprint-drawing';
import type { Footprint } from '@/lib/pcb/board';
import { pcbPadPath } from '@/lib/pcb/geometry';
import LibraryPreviewViewport, { measurePreviewBounds } from '../library/LibraryPreviewViewport';
import PCBGraphic from '../layout/PCBGraphic';

const measurementBox = '-2 -2 4 4';

export function ProjectFootprintPreview({
  footprint,
  interactive = false,
}: {
  footprint: FootprintDrawing;
  interactive?: boolean;
}) {
  const drawing = useRef<SVGGElement>(null);
  const [viewBox, setViewBox] = useState(measurementBox);
  useLayoutEffect(() => {
    const group = drawing.current;
    const svg = group?.ownerSVGElement;
    if (!group || !svg) return;
    const measure = () => {
      const bounds = interactive ? measurePreviewBounds(group, measurementBox) : group.getBBox();
      if (!bounds || (!bounds.width && !bounds.height)) return;
      const size = Math.max(bounds.width, bounds.height, 1) * 1.25;
      setViewBox(
        `${bounds.x + bounds.width / 2 - size / 2} ${bounds.y + bounds.height / 2 - size / 2} ${size} ${size}`,
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(svg);
    return () => observer.disconnect();
  }, [footprint, interactive]);
  const geometry = (
    <g ref={drawing}>
      {footprint.graphics
        .filter(
          (graphic) => interactive || (graphic.kind !== 'text' && graphic.kind !== 'dimension'),
        )
        .map((graphic, index) => (
          <PCBGraphic
            key={graphic.id ?? index}
            graphic={graphic}
            color="var(--symbol)"
            width={graphic.width || 0.12}
          />
        ))}
      {footprint.pads.map((pad, index) => (
        <g
          key={pad.id ?? index}
          data-preview-pad={pad.number}
          transform={`translate(${pad.x} ${pad.y}) rotate(${-pad.rotation})`}
          fill={interactive ? 'var(--profile-accent)' : 'var(--symbol)'}
        >
          {pad.shape === 'circle' ? (
            <circle r={pad.size.x / 2} />
          ) : pad.shape === 'oval' ? (
            <rect
              x={-pad.size.x / 2}
              y={-pad.size.y / 2}
              width={pad.size.x}
              height={pad.size.y}
              rx={Math.min(pad.size.x, pad.size.y) / 2}
            />
          ) : (
            <path d={pcbPadPath(pad)} />
          )}
          {pad.drill && (
            <PadDrillGraphic pad={pad} fill={interactive ? 'var(--canvas)' : 'var(--panel)'} />
          )}
          {interactive && pad.number && (
            <text
              textAnchor="middle"
              dominantBaseline="central"
              fill="var(--profile-accent-foreground)"
              fontSize={Math.min(pad.size.x, pad.size.y) * 0.55}
            >
              {pad.number}
            </text>
          )}
        </g>
      ))}
    </g>
  );
  if (interactive)
    return (
      <LibraryPreviewViewport kind="footprint" fitBox={viewBox}>
        {geometry}
      </LibraryPreviewViewport>
    );
  return (
    <div className="component-preview" aria-description="Board-only footprint">
      <svg
        className="footprint-identity-preview"
        viewBox={viewBox}
        role="img"
        aria-label="Footprint preview"
      >
        {geometry}
      </svg>
    </div>
  );
}

/** Board-only packages have no schematic symbol; preview their actual local geometry. */
export default function FootprintIdentity({
  footprint,
  actions,
}: {
  footprint: Footprint;
  actions?: ReactNode;
}) {
  return (
    <div className="inspector-symbol">
      <ProjectFootprintPreview footprint={footprint} />
      <div>
        <strong title={footprint.libraryId}>{footprint.libraryId}</strong>
      </div>
      {actions}
    </div>
  );
}
