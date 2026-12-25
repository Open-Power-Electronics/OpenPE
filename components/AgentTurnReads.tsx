'use client';
import { Fragment, memo, useState } from 'react';
import { ChevronRight, FileText } from 'lucide-react';
import { placeLabel, rangeLabels, type FileCitation, type FileRead } from '@/lib/project-folder';

/** Files this turn received from the project folder, as recorded by the host. */
export default memo(function AgentTurnReads({
  reads,
  active,
  onOpen,
}: {
  reads: readonly FileRead[];
  active: boolean;
  onOpen: (citation: FileCitation) => void;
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
        {reads.map(({ name, folderId, places }) => (
          <li key={`${folderId}/${name}`}>
            <span>{name}</span>
            <span>
              {places.map((place) => (
                <span key={`${place.version} ${place.sheet ?? ''}`}>
                  {rangeLabels(place).map((label, index) => {
                    const { ranges, ...where } = place;
                    const range = ranges.at(index);
                    const one = { ...where, ranges: range ? [range] : [] };
                    return (
                      <Fragment key={index}>
                        {index > 0 && ', '}
                        <button
                          type="button"
                          aria-label={`Open ${name}, ${placeLabel(one)}`}
                          onClick={(event) => {
                            if (active && event.currentTarget.getClientRects().length)
                              onOpen({ name, folderId, ...where, ...(range && { range }) });
                          }}
                        >
                          {label}
                        </button>
                      </Fragment>
                    );
                  })}
                </span>
              ))}
            </span>
          </li>
        ))}
      </ul>
    </details>
  );
});
