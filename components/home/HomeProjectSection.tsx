'use client';

import { useId, useLayoutEffect, useRef, useState, type ComponentProps } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import type { RecentProject } from '@/lib/bridge';
import { guardButtonActivation } from '../button-activation';
import HomeProjectCard from './HomeProjectCard';

const pageSize = 9;

export default function HomeProjectSection({
  title,
  entries,
  additional = [],
  active,
  ...cardProps
}: Omit<ComponentProps<typeof HomeProjectCard>, 'entry'> & {
  title: string;
  entries: readonly RecentProject[];
  additional?: readonly RecentProject[];
}) {
  const id = useId();
  const [expanded, setExpanded] = useState(true);
  const [loaded, setLoaded] = useState(0);
  const grid = useRef<HTMLDivElement>(null);
  const firstAdded = useRef(0);
  const visible = loaded ? [...entries, ...additional.slice(0, loaded)] : entries;
  useLayoutEffect(() => {
    if (!loaded) return;
    // Keep focus on the first new card when the button moves down or disappears.
    const first =
      grid.current?.querySelectorAll<HTMLButtonElement>('.home-example')[firstAdded.current];
    first?.focus({ preventScroll: true });
    first?.scrollIntoView({ block: 'start', inline: 'nearest' });
  }, [loaded]);
  return (
    <section className="home-examples" aria-labelledby={`${id}-heading`}>
      <div className="home-section-heading">
        <h2 id={`${id}-heading`}>
          <button
            type="button"
            className="home-section-toggle"
            aria-expanded={expanded}
            aria-controls={`${id}-cards`}
            onClick={() => setExpanded((value) => !value)}
            onKeyDown={guardButtonActivation}
            onKeyUp={guardButtonActivation}
          >
            <ChevronRight size={16} aria-hidden="true" />
            {title}
          </button>
        </h2>
      </div>
      <div ref={grid} id={`${id}-cards`} className="home-example-list" hidden={!expanded}>
        {cardProps.recent && !entries.length && (
          <p className="home-recent-empty">Projects you open or save will appear here.</p>
        )}
        {visible.map((entry) => (
          <HomeProjectCard
            key={entry.id}
            entry={entry}
            active={active && expanded}
            {...cardProps}
          />
        ))}
        {loaded < additional.length && (
          <button
            type="button"
            className="home-load-more"
            aria-controls={`${id}-cards`}
            onClick={() => {
              firstAdded.current = visible.length;
              setLoaded((count) => count + pageSize);
            }}
            onKeyDown={guardButtonActivation}
            onKeyUp={guardButtonActivation}
          >
            Load more
            <ChevronDown size={16} aria-hidden="true" />
          </button>
        )}
      </div>
    </section>
  );
}
