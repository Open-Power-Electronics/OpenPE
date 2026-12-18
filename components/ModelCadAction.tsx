import type { ButtonHTMLAttributes, ReactNode } from 'react';
import styles from './ModelCadTools.module.css';

/** A short command in the dock, with its full action available by name or on hover. */
export default function ModelCadAction({
  label,
  children,
  compactIcon,
  className,
  type = 'button',
  ...props
}: Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'aria-label' | 'title' | 'children'> & {
  label: string;
  children: string;
  compactIcon?: ReactNode;
}) {
  return (
    <button
      type={type}
      className={compactIcon ? `${className} ${styles.finishSketch}` : className}
      aria-label={label}
      title={label}
      {...props}
    >
      {compactIcon ? (
        <>
          {compactIcon}
          <span>{children}</span>
        </>
      ) : (
        children
      )}
    </button>
  );
}
