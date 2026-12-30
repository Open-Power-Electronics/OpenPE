import type { LucideIcon } from 'lucide-react';
import type { Ref } from 'react';

export default function RevealButton({
  icon: Icon,
  label,
  onClick,
  active,
  expanded,
  disabled,
  ref,
  controls,
  keyShortcuts,
  className = '',
  iconSize = 16,
}: {
  icon: LucideIcon;
  label: string;
  onClick: () => void;
  active?: boolean;
  expanded?: boolean;
  disabled?: boolean;
  ref?: Ref<HTMLButtonElement>;
  controls?: string;
  keyShortcuts?: string;
  className?: string;
  iconSize?: number;
}) {
  return (
    <button
      ref={ref}
      type="button"
      className={`reveal-button${active ? ' active' : ''}${className ? ` ${className}` : ''}`}
      aria-label={label}
      aria-keyshortcuts={keyShortcuts}
      aria-pressed={active}
      aria-expanded={expanded}
      aria-controls={controls}
      disabled={disabled}
      onClick={onClick}
    >
      <Icon size={iconSize} aria-hidden="true" />
      {active !== undefined && <span className="editor-view-hint" title={label} aria-hidden />}
      <span className="reveal-button-label" aria-hidden="true">
        <span>{label}</span>
      </span>
    </button>
  );
}
