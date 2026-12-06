import type { ReactNode } from 'react';
import Logo from './Logo';

export default function AppHeader({
  title,
  inert,
  message,
  children,
}: {
  title?: string;
  inert?: boolean;
  message?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <header className="app-header" inert={inert}>
      <div className="brand">
        <div className="brand-mark">
          <Logo size={32} />
        </div>
        <strong>OpenPE</strong>
      </div>
      {title && (
        <>
          <span className="header-separator" />
          <div className="breadcrumb">
            <strong>{title}</strong>
          </div>
        </>
      )}
      {message}
      {children && <div className="app-header-actions">{children}</div>}
    </header>
  );
}
