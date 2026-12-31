import { useLayoutEffect, useRef } from 'react';
import { scrollMovesAnchor } from '@/lib/popup-scroll';
import { editorViewIcons, editorViewLabels, type EditorView } from '../EditorViewSwitch';
import { partsLocationBlock, type PartsRow } from './parts-list';

export type PartsAnchor = {
  row: PartsRow;
  trigger: HTMLButtonElement;
  x: number;
};

const destinations = ['canvas', 'layout', '3d'] as const;

export default function PartsLocations({
  anchor,
  blocked,
  onClose,
  onLocate,
}: {
  anchor: PartsAnchor;
  blocked: string;
  onClose: () => void;
  onLocate: (mode: EditorView) => void;
}) {
  const popup = useRef<HTMLDivElement>(null);
  const { row } = anchor;
  useLayoutEffect(() => {
    const { trigger, x } = anchor;
    const node = popup.current!;
    node.showPopover();
    const tableRow = trigger.closest('tr')!;
    const rect = tableRow.getBoundingClientRect();
    const top = rect.bottom + 4;
    node.style.left =
      Math.max(8, Math.min(x - node.offsetWidth / 2, window.innerWidth - node.offsetWidth - 8)) +
      'px';
    node.style.top =
      Math.max(
        8,
        top + node.offsetHeight <= window.innerHeight - 8 ? top : rect.top - node.offsetHeight - 4,
      ) + 'px';
    node.querySelector('button')?.focus({ preventScroll: true });

    const outside = (event: PointerEvent) => {
      if (!node.contains(event.target as Node) && !tableRow.contains(event.target as Node))
        onClose();
    };
    const scroll = (event: Event) => {
      if (scrollMovesAnchor(event, trigger)) onClose();
    };
    document.addEventListener('pointerdown', outside, true);
    window.addEventListener('scroll', scroll, true);
    window.addEventListener('resize', onClose);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      window.removeEventListener('scroll', scroll, true);
      window.removeEventListener('resize', onClose);
      if (node.matches(':popover-open')) node.hidePopover();
    };
  }, [anchor, onClose]);

  return (
    <div
      ref={popup}
      popover="manual"
      className="parts-locations"
      role="group"
      aria-label={'Locate ' + row.cells.ref}
      aria-description={row.cells.sheet}
      onBlur={(event) => {
        if (
          event.relatedTarget &&
          event.relatedTarget !== anchor.trigger &&
          !event.currentTarget.contains(event.relatedTarget)
        )
          onClose();
      }}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          onClose();
          anchor.trigger.focus({ preventScroll: true });
        }
        if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
          event.preventDefault();
          event.stopPropagation();
          const buttons = Array.from(
            event.currentTarget.querySelectorAll<HTMLButtonElement>('button:enabled'),
          );
          const current = buttons.indexOf(document.activeElement as HTMLButtonElement);
          buttons[
            (current + (event.key === 'ArrowLeft' ? -1 : 1) + buttons.length) % buttons.length
          ]?.focus();
        }
      }}
    >
      {destinations.map((mode) => {
        const Icon = editorViewIcons[mode];
        const reason = partsLocationBlock(row, mode, blocked);
        const label = editorViewLabels[mode];
        return (
          <button
            key={mode}
            type="button"
            className="icon-button"
            aria-label={`Locate ${row.cells.ref} in ${label}`}
            aria-description={reason || undefined}
            title={`Locate at ${label}`}
            disabled={!!reason}
            onClick={() => onLocate(mode)}
          >
            <Icon size={16} aria-hidden />
          </button>
        );
      })}
    </div>
  );
}
