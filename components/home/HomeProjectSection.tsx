'use client';

import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentProps,
  type CSSProperties,
} from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { RecentProject } from '@/lib/bridge';
import { defaultHomeColumns } from '@/lib/appearance';
import { guardButtonActivation } from '../button-activation';
import HomeProjectCard from './HomeProjectCard';

export default function HomeProjectSection({
  title,
  entries,
  columns = defaultHomeColumns,
  starred,
  additional = [],
  active,
  ...cardProps
}: Omit<ComponentProps<typeof HomeProjectCard>, 'entry'> & {
  title: string;
  entries: readonly RecentProject[];
  columns?: number;
  starred?: readonly RecentProject[];
  additional?: readonly RecentProject[];
}) {
  const id = useId();
  const [expanded, setExpanded] = useState(true);
  const [columnLimit, setColumnLimit] = useState(columns);
  const [page, setPage] = useState(0);
  const track = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLButtonElement>(null);
  const focusedStar = useRef<number | null>(null);
  const unstarred = (entry: RecentProject) => !cardProps.isStarred(entry.id);
  const projects = starred
    ? [...starred, ...entries.filter(unstarred), ...additional.filter(unstarred)]
    : entries;
  const perRow = Math.min(columns, columnLimit);
  const pageSize = starred ? perRow * 2 : cardProps.recent ? perRow : Math.max(1, projects.length);
  const pageCount = Math.max(1, Math.ceil(projects.length / pageSize));
  const current = Math.min(page, pageCount - 1);

  useLayoutEffect(() => {
    const node = track.current;
    if (!node || !active || !expanded) return;
    const measure = () => {
      const limit = Number(getComputedStyle(node).getPropertyValue('--home-column-limit'));
      setColumnLimit(limit || columns);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [active, expanded, columns]);

  // A new column count changes which projects belong to each page.
  useLayoutEffect(() => {
    setPage(0);
    track.current?.scrollTo({ left: 0, behavior: 'instant' });
  }, [perRow]);
  useLayoutEffect(() => {
    if (page >= pageCount) setPage(pageCount - 1);
  }, [page, pageCount]);

  useLayoutEffect(() => {
    if (focusedStar.current === null) return;
    if (active && expanded && document.activeElement === document.body) {
      const buttons = track.current?.querySelectorAll<HTMLButtonElement>(
        '.home-example-list:not([inert]) .home-project-star',
      );
      (buttons?.[Math.min(focusedStar.current, buttons.length - 1)] ?? heading.current)?.focus();
    }
    focusedStar.current = null;
  }, [starred, active, expanded]);

  function move(direction: -1 | 1) {
    const node = track.current;
    if (!node || pageCount < 2) return;
    const step = (node.scrollWidth - node.clientWidth) / (pageCount - 1);
    node.scrollTo({ left: (current + direction) * step });
  }

  return (
    <section className="home-examples" aria-labelledby={`${id}-heading`}>
      <div className="home-section-heading">
        <h2 id={`${id}-heading`}>
          <button
            ref={heading}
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
        {expanded && pageCount > 1 && (
          <div className="home-page-controls">
            <button
              type="button"
              className="icon-button"
              aria-label={`Previous ${title} page`}
              aria-controls={`${id}-cards`}
              disabled={current === 0}
              onClick={() => move(-1)}
              onKeyDown={guardButtonActivation}
              onKeyUp={guardButtonActivation}
            >
              <ChevronLeft size={16} aria-hidden="true" />
            </button>
            <span aria-live="polite" aria-atomic="true">
              {current + 1} / {pageCount}
            </span>
            <button
              type="button"
              className="icon-button"
              aria-label={`Next ${title} page`}
              aria-controls={`${id}-cards`}
              disabled={current === pageCount - 1}
              onClick={() => move(1)}
              onKeyDown={guardButtonActivation}
              onKeyUp={guardButtonActivation}
            >
              <ChevronRight size={16} aria-hidden="true" />
            </button>
          </div>
        )}
      </div>
      <div
        ref={track}
        id={`${id}-cards`}
        className="home-project-pages"
        style={{ '--home-columns': perRow } as CSSProperties}
        hidden={!expanded}
        onScroll={(event) => {
          const node = event.currentTarget;
          const distance = node.scrollWidth - node.clientWidth;
          if (!distance) return;
          const index = Math.round((node.scrollLeft / distance) * (pageCount - 1));
          setPage(Math.max(0, Math.min(index, pageCount - 1)));
        }}
      >
        {cardProps.recent && !entries.length && (
          <p className="home-recent-empty">No recent projects.</p>
        )}
        {/* Keep adjacent grids ready for swiping. Only the current page activates previews. */}
        {!!projects.length &&
          Array.from({ length: pageCount }, (_, index) => (
            <div className="home-example-list" key={index} inert={index !== current}>
              {Math.abs(index - current) <= 1 &&
                projects.slice(index * pageSize, (index + 1) * pageSize).map((entry, slot) => (
                  <HomeProjectCard
                    key={entry.id}
                    entry={entry}
                    active={active && expanded && index === current}
                    {...cardProps}
                    onToggleStar={(id) => {
                      if (starred) focusedStar.current = slot;
                      return cardProps.onToggleStar(id);
                    }}
                  />
                ))}
            </div>
          ))}
      </div>
    </section>
  );
}
