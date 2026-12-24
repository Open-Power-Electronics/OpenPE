import type { ReactNode } from 'react';
import Logo from './Logo';
import { guardButtonActivation } from './button-activation';

export default function AppHeader({
  title,
  home,
  inert,
  onHome,
  onRename,
  children,
}: {
  title?: string;
  home: boolean;
  inert?: boolean;
  onHome?: () => void;
  onRename?: () => void;
  children?: ReactNode;
}) {
  return (
    <header className="app-header" data-compact={!title || undefined} inert={inert}>
      <div className="brand-mark">
        <button
          type="button"
          className="navigation-button rail-button"
          aria-label="Open Home"
          aria-current={home ? 'page' : undefined}
          title="Open Home"
          onClick={onHome}
          onKeyDown={guardButtonActivation}
          onKeyUp={guardButtonActivation}
        >
          <Logo size={32} />
        </button>
      </div>
      {title &&
        (onRename ? (
          <button
            type="button"
            className="header-project-title"
            title={title}
            aria-label={`Rename project, ${title}`}
            aria-description="Double-click to rename"
            onDoubleClick={onRename}
            onClick={(event) => {
              if (event.detail === 0) onRename();
            }}
            onKeyDown={guardButtonActivation}
            onKeyUp={guardButtonActivation}
          >
            {title}
          </button>
        ) : (
          <strong className="header-project-title" title={title}>
            {title}
          </strong>
        ))}
      {children && <div className="app-header-actions">{children}</div>}
    </header>
  );
}
