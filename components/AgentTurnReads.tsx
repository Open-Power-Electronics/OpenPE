'use client';
import { memo, useState } from 'react';
import { ChevronRight, FileText } from 'lucide-react';
import { placeLabel, type FileRead } from '@/lib/project-folder';

/** Files this turn received from the project folder, as recorded by the host. */
export default memo(function AgentTurnReads({
  reads,
  active,
}: {
  reads: readonly FileRead[];
  active: boolean;
}) {
  const [initiallyOpen] = useState(reads.length <= 5);
  return (
    <details className="agent-turn-reads" open={initiallyOpen}>
      <summary
        className="agent-disclosure-row"
        onClick={(event) => {
          if (!active) event.preventDefault();
        }}
      >
        <FileText size={16} aria-hidden="true" />
        <span>
          {reads.length} {reads.length === 1 ? 'file' : 'files'} read from the project folder
        </span>
        <ChevronRight size={14} className="tool-chevron" aria-hidden="true" />
      </summary>
      <ul>
        {reads.map(({ name, places }) => (
          <li key={name}>
            <span>{name}</span>
            <span>
              {places.map((place) => (
                <span key={place.sheet ?? ''}>{placeLabel(place)}</span>
              ))}
            </span>
          </li>
        ))}
      </ul>
    </details>
  );
});
