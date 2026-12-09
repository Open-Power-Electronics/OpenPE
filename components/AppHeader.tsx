import type { KeyboardEvent, ReactNode } from 'react';
import Logo from './Logo';

function guardHomeKey(event: KeyboardEvent<HTMLButtonElement>) {
  if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) event.preventDefault();
}

export default function AppHeader({
  title,
  inert,
  onHome,
  children,
}: {
  title?: string;
  inert?: boolean;
  onHome?: () => void;
  children?: ReactNode;
}) {
  const mark = <Logo size={32} />;
  return (
    <header className="app-header" inert={inert}>
      <div className="brand">
        <div className="brand-mark">
          {onHome ? (
            <button
              type="button"
              className="navigation-button rail-button"
              aria-label="Open Home"
              title="Open Home"
              onClick={onHome}
              onKeyDown={guardHomeKey}
              onKeyUp={guardHomeKey}
            >
              {mark}
            </button>
          ) : (
            mark
          )}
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
      {children && <div className="app-header-actions">{children}</div>}
    </header>
  );
}
