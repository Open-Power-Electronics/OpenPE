'use client';

import type { ReactNode } from 'react';
import { guardButtonActivation } from './button-activation';
import { editorShortcutKeys, type EditorShortcut } from './editor-shortcuts';

type Side = 'left' | 'right';

function PaneIcon({ children, size = 17 }: { children: ReactNode; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}

export function SplitEditorIcon() {
  return (
    <PaneIcon>
      <rect x="1.5" y="4.25" width="8.25" height="15.5" rx="2.6" />
      <rect
        x="14.25"
        y="4.25"
        width="8.25"
        height="15.5"
        rx="2.6"
        fill="currentColor"
        fillOpacity="0.18"
      />
      <path d="M2 9H9.25 M14.75 9H22" strokeWidth="1.3" />
    </PaneIcon>
  );
}

export function ClosePaneIcon({ side }: { side: Side }) {
  return (
    <PaneIcon size={20}>
      <g
        transform={side === 'right' ? 'translate(24 0) scale(-1 1)' : undefined}
        strokeWidth="1.2"
      >
        <rect
          x="16.75"
          y="4.5"
          width="5.75"
          height="15"
          rx="2.15"
          stroke="var(--muted)"
          strokeOpacity="0.8"
        />
        <rect
          className="pane-close-target"
          x="1.25"
          y="4.5"
          width="11.5"
          height="15"
          rx="3"
          fill="currentColor"
          fillOpacity="0.04"
        />
        <path d="M4.4 9.4l5.2 5.2m0-5.2-5.2 5.2" strokeWidth="1.3" />
      </g>
    </PaneIcon>
  );
}

export function SidebarIcon({
  side,
  visible,
  size,
}: {
  side: Side;
  visible: boolean;
  size?: number;
}) {
  const offset = visible ? 3 : 5;
  const x = side === 'left' ? 12 - offset : 12 + offset;
  return (
    <PaneIcon size={size}>
      <rect x="3" y="4.25" width="18" height="15.5" rx="4" />
      <path d={visible ? `M${x} 4.25V19.75` : `M${x} 7.75V16.25`} />
    </PaneIcon>
  );
}

export default function SidebarToggle({
  visible,
  onToggle,
  disabled,
  className = '',
  side = 'right',
  label = side === 'left' ? 'Toggle sidebar' : 'Toggle right sidebar',
  nativeTitle = true,
  shortcut,
}: {
  side?: Side;
  label?: string;
  nativeTitle?: boolean;
  shortcut?: EditorShortcut;
  visible: boolean;
  onToggle: () => void;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <button
      type="button"
      className={`tool-button sidebar-toggle${className ? ` ${className}` : ''}`}
      aria-label={label}
      aria-keyshortcuts={shortcut && editorShortcutKeys(shortcut)}
      title={nativeTitle ? label : undefined}
      aria-pressed={visible}
      disabled={disabled}
      onKeyDown={guardButtonActivation}
      onKeyUp={guardButtonActivation}
      onClick={onToggle}
    >
      <SidebarIcon side={side} visible={visible} />
    </button>
  );
}
