import type { LucideIcon } from 'lucide-react';
import { guardButtonActivation } from './button-activation';

export default function NavigationButton({
  icon: Icon,
  label,
  onClick,
  onIntent,
  active = false,
  unsaved = false,
  accessibleLabel = label,
  hasMenu = false,
  menuOpen = false,
}: {
  icon: LucideIcon;
  label: string;
  onClick?: () => void;
  onIntent?: () => void;
  active?: boolean;
  unsaved?: boolean;
  accessibleLabel?: string;
  hasMenu?: boolean;
  menuOpen?: boolean;
}) {
  const className = `navigation-button rail-button${active ? ' active' : ''}`;
  const content = (
    <>
      <Icon size={18} aria-hidden="true" />
      {unsaved && <span className="dirty-dot" aria-hidden="true" />}
    </>
  );
  return onClick ? (
    <button
      type="button"
      className={className}
      aria-description={label}
      aria-label={accessibleLabel}
      aria-current={active ? 'page' : undefined}
      onClick={onClick}
      onPointerEnter={onIntent}
      onFocus={onIntent}
      onKeyDown={guardButtonActivation}
      onKeyUp={guardButtonActivation}
      aria-haspopup={hasMenu ? 'menu' : undefined}
      aria-expanded={hasMenu ? menuOpen : undefined}
    >
      {content}
    </button>
  ) : (
    <span
      className={className}
      role="img"
      aria-description={label}
      aria-label={accessibleLabel}
      aria-current={active ? 'page' : undefined}
    >
      {content}
    </span>
  );
}
