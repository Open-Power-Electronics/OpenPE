'use client';
import { useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { Box, Layers, type LucideIcon } from 'lucide-react';
import { profileIcons } from './ModelSketchIcons';
import { regularHexagon } from './model-cad-parameters';
import type { ModelCadSketchContour } from '@/lib/assembly/cad/sketch';
import {
  profileDimension,
  type ProfileGroup,
  type MachiningProfile,
} from './model-cad-machining-sketch';
import styles from './ModelCadProfileList.module.css';

export const profileNames: Record<MachiningProfile['kind'], string> = {
  rectangle: 'Rectangle',
  circle: 'Circle',
  hexagon: 'Hexagon',
  slot: 'Round-ended slot',
  notch: 'Open slot',
  countersink: 'Countersink',
};
type Entry = { index: number; caption: string; size: string; detail: string; Icon: LucideIcon };
const mm = (value: number) => String(Number(value.toFixed(3)));

type ProfileView = 'sketch' | 'solid';

function profileSize(profile: MachiningProfile, view: ProfileView) {
  const { size, diameter } = profileDimension(profile);
  const top = view === 'solid' ? profile.topDiameter : undefined;
  const section = diameter
    ? 'Ø' + mm(size.x) + (top === undefined ? '' : ' → Ø' + mm(top))
    : profile.kind === 'notch'
      ? mm(size.x) + ' × ' + mm(profile.height) + ' R' + mm(size.x / 2)
      : profile.kind === 'hexagon'
        ? mm(profile.height) + ' mm across flats'
        : mm(size.x) + ' × ' + mm(size.y);
  const angle = profile.angle ? ' · ' + mm(profile.angle) + '°' : '';
  if (view === 'sketch') return profile.kind === 'hexagon' ? section : section + ' mm' + angle;
  return section + (profile.kind === 'hexagon' ? ' · ' : ' × ') + mm(profile.depth) + ' mm' + angle;
}

// Use ordinals only to distinguish repeated profiles of the same kind.
function distinguish(entries: Entry[]) {
  const counts = new Map<string, number>();
  const seen = new Map<string, number>();
  for (const { caption } of entries) counts.set(caption, (counts.get(caption) ?? 0) + 1);
  for (const entry of entries) {
    const { caption } = entry;
    if (counts.get(caption) === 1) continue;
    const ordinal = (seen.get(caption) ?? 0) + 1;
    seen.set(caption, ordinal);
    entry.caption = caption + ' ' + ordinal;
  }
  return entries;
}

// The drawing works with one profile per slot or countersink. Only the numeric
// parameter editor addresses the underlying individual cutters.
export function machiningEntries(groups: ProfileGroup[], view: ProfileView = 'solid'): Entry[] {
  const mixedPlanes = groups.some(({ profile }) => profile.plane !== groups[0].profile.plane);
  return distinguish(
    groups.map(({ row, count, profile }) => {
      const kind = profile.kind;
      return {
        index: row,
        caption: !row
          ? 'Stock · ' + profileNames[kind]
          : count
            ? profileNames[kind]
            : 'New ' + profileNames[kind].toLowerCase(),
        size: profileSize(profile, view),
        detail: mixedPlanes ? profile.plane : '',
        Icon: !row ? Box : profileIcons[kind],
      };
    }),
  );
}
export function contourEntries(contours: readonly ModelCadSketchContour[]) {
  return distinguish(contours.map(contourEntry));
}
function contourEntry(contour: ModelCadSketchContour, index: number): Entry {
  const { size, profile, operation } = contour;
  const kind = regularHexagon(contour) ? 'hexagon' : profile.kind;
  const caption = kind === 'polygon' ? 'Polygon' : profileNames[kind];
  const measure =
    kind === 'circle'
      ? 'Ø' + mm(size.x)
      : kind === 'hexagon'
        ? mm(size.y) + ' mm across flats'
        : mm(size.x) + ' × ' + mm(size.y);
  return {
    index,
    caption,
    size: kind === 'hexagon' ? measure : measure + ' mm',
    detail: operation[0].toUpperCase() + operation.slice(1),
    Icon: profileIcons[kind],
  };
}

/** Keep the active profile in view when changing shape adds another row of settings. */
export default function ModelCadProfileList({
  target,
  name,
  items,
  current,
  onInspect,
  onSelect,
}: {
  target: HTMLDivElement | null;
  name: string;
  items: Entry[];
  current?: number;
  onInspect: (index: number | undefined) => void;
  onSelect?: (index: number) => void;
}) {
  const list = useRef<HTMLDivElement>(null);
  const interactive = !!onSelect && items.length > 1;
  useLayoutEffect(() => {
    if (interactive) return () => onInspect(undefined);
  }, [interactive, onInspect]);
  useLayoutEffect(() => {
    const node = list.current;
    const active = node?.querySelector<HTMLElement>('[aria-current=true]');
    if (!node || !active) return;
    function reveal() {
      if (!node || !active || !node.clientHeight) return;
      const top = active.offsetTop;
      if (top < node.scrollTop) node.scrollTop = top;
      else if (top + active.offsetHeight > node.scrollTop + node.clientHeight)
        node.scrollTop = top + active.offsetHeight - node.clientHeight;
    }
    reveal();
    const observer = new ResizeObserver(reveal);
    observer.observe(node);
    return () => observer.disconnect();
  }, [current, items.length, target]);
  if (!target || items.length < 2) return null;
  const entryPoint = items.find((item) => item.index === current) ?? items[0];
  return createPortal(
    <div className={styles.panel}>
      <div className={styles.title + ' editor-dock-header'}>
        <Layers size={15} aria-hidden />
        <strong title={name}>{name}</strong>
      </div>
      <div ref={list} className={styles.list} role="group" aria-label="Draft profiles">
        {items.map(({ index, caption, size, detail, Icon }, i) => (
          <button
            type="button"
            key={index}
            title={[caption, detail, size].filter(Boolean).join(' · ')}
            aria-label={[caption, detail, size].filter(Boolean).join(' ')}
            aria-current={current === index}
            disabled={!onSelect}
            tabIndex={index === entryPoint?.index ? 0 : -1}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) {
                if (event.key === 'Enter' || event.key === ' ') event.preventDefault();
                return;
              }
              const last = items.length - 1;
              let next: number;
              if (event.key === 'ArrowDown') next = Math.min(i + 1, last);
              else if (event.key === 'ArrowUp') next = Math.max(i - 1, 0);
              else if (event.key === 'Home') next = 0;
              else if (event.key === 'End') next = last;
              else return;
              event.preventDefault();
              event.stopPropagation();
              list.current?.querySelectorAll('button')[next]?.focus();
            }}
            onPointerEnter={() => {
              if (onSelect) onInspect(index);
            }}
            onPointerLeave={() => onInspect(undefined)}
            onFocus={() => {
              if (onSelect) onInspect(index);
            }}
            onBlur={() => onInspect(undefined)}
            onClick={() => {
              onInspect(undefined);
              onSelect?.(index);
            }}
          >
            <Icon size={17} aria-hidden />
            <strong>{caption}</strong>
            <span>{detail || size}</span>
          </button>
        ))}
      </div>
    </div>,
    target,
  );
}
