'use client';
import { guardButtonActivation } from './button-activation';

export default function ToggleSetting({
  label,
  description,
  checked,
  disabled,
  onChange,
  className = 'appearance-row',
}: {
  label: string;
  description?: string;
  checked: boolean;
  disabled: boolean;
  onChange: (value: boolean) => void;
  className?: string;
}) {
  return (
    <div className={className}>
      <span>{label}</span>
      <button
        type="button"
        role="switch"
        className="appearance-toggle"
        aria-label={label}
        aria-description={description}
        aria-checked={checked}
        disabled={disabled}
        onKeyDown={guardButtonActivation}
        onClick={() => onChange(!checked)}
      >
        <span />
      </button>
    </div>
  );
}
