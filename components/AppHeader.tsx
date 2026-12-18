import type { ReactNode } from 'react';
import Logo from './Logo';
import { guardButtonActivation } from './button-activation';

export default function AppHeader({
  title,
  home,
  inert,
  onHome,
  children,
}: {
  title?: string;
  home: boolean;
  inert?: boolean;
  onHome: () => void;
  children?: ReactNode;
}) {
  return (
    <header className="app-header" inert={inert}>
      <div className="brand-mark">
        <button
          type="button"
          className="navigation-button rail-button"
          aria-label="Home"
          aria-current={home ? 'page' : undefined}
          title="Home"
          onClick={onHome}
          onKeyDown={guardButtonActivation}
          onKeyUp={guardButtonActivation}
        >
          <Logo size={32} />
        </button>
      </div>
      {title && <strong className="header-project-title">{title}</strong>}
      {children && <div className="app-header-actions">{children}</div>}
    </header>
  );
}
