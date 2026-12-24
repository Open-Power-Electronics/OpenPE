'use client';

import { guardButtonActivation } from './button-activation';

type Side = 'left' | 'right';

export function SidebarIcon({
  side,
  visible,
  size = 17,
}: {
  side: Side;
  visible: boolean;
  size?: number;
}) {
  const inset = visible ? 6 : 4;
  const x = side === 'left' ? 3 + inset : 21 - inset;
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
      <rect x="3" y="4.25" width="18" height="15.5" rx="4" />
      <path d={visible ? `M${x} 4.25V19.75` : `M${x} 7.75V16.25`} />
    </svg>
  );
}

export default function SidebarToggle({
  visible,
  onToggle,
  disabled,
  className = '',
  side = 'right',
}: {
  side?: Side;
  visible: boolean;
  onToggle: () => void;
  disabled?: boolean;
  className?: string;
}) {
  const label = side === 'left' ? 'Toggle sidebar' : 'Toggle right sidebar';
  return (
    <button
      type="button"
      className={`tool-button sidebar-toggle${className ? ` ${className}` : ''}`}
      aria-label={label}
      title={label}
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
