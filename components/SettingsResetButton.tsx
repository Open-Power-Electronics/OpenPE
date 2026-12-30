import { RotateCcw } from 'lucide-react';
import { guardButtonActivation } from './button-activation';

export default function SettingsResetButton({
  label,
  disabled,
  onClick,
}: {
  label: string;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className="icon-button settings-reset"
      aria-label={label}
      title={label}
      disabled={disabled}
      onKeyDown={guardButtonActivation}
      onClick={onClick}
    >
      <RotateCcw size={16} aria-hidden="true" />
    </button>
  );
}
