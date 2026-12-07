import { LoaderCircle, type LucideIcon } from 'lucide-react';
import type { ComponentPropsWithRef, ReactNode } from 'react';

type FooterActionProps = Omit<
  ComponentPropsWithRef<'button'>,
  'children' | 'className' | 'aria-label' | 'aria-busy'
> & {
  label: string;
  icon?: LucideIcon;
  leadingIcon?: ReactNode;
  variant?: 'primary' | 'secondary' | 'quiet';
  busy?: boolean;
  busyLabel?: string;
};

export default function FooterAction({
  label,
  icon: Icon,
  leadingIcon,
  variant = 'primary',
  busy,
  busyLabel,
  title,
  ...props
}: FooterActionProps) {
  const text = busy && busyLabel ? busyLabel : label;
  return (
    <button
      type="button"
      {...props}
      className={`dialog-button ${variant} ${Icon ? 'dialog-footer-icon' : 'dialog-footer-text'}`}
      aria-label={label}
      title={title ?? text}
      aria-busy={busy}
    >
      {!Icon ? (
        <>
          {leadingIcon && (
            <span className="dialog-footer-leading-icon" aria-hidden="true">
              {leadingIcon}
            </span>
          )}
          {text}
        </>
      ) : busy ? (
        <LoaderCircle className="spin" size={18} aria-hidden="true" />
      ) : (
        <Icon size={18} aria-hidden="true" />
      )}
    </button>
  );
}
