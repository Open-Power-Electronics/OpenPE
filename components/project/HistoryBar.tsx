'use client';

import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { ChevronLeft } from 'lucide-react';
import ToolbarGrip from '../ToolbarGrip';

export type HistoryPanel = 'timeline' | 'versions' | 'commit';

export default function HistoryBar({
  visible,
  panel,
  onBack,
  notices,
  tools,
  children,
}: {
  visible: boolean;
  panel: HistoryPanel | null;
  onBack: () => void;
  notices: ReactNode;
  tools: ReactNode;
  children: ReactNode;
}) {
  const bar = useRef<HTMLDivElement>(null);
  const contents = useRef<HTMLDivElement>(null);
  const previous = useRef<HistoryPanel | null>(null);
  useLayoutEffect(() => {
    if (visible && !panel && previous.current) {
      contents.current
        ?.querySelector<HTMLButtonElement>(`[data-opens="${previous.current}"]`)
        ?.focus({ preventScroll: true });
    }
    previous.current = visible ? panel : null;
  }, [visible, panel]);
  // Measure only the unconstrained inner stack. The outer shell can reverse
  // an in-flight transition without scaling or reflowing any control.
  useLayoutEffect(() => {
    const shell = bar.current;
    const stack = contents.current;
    if (!visible || !shell || !stack) return;
    const viewport = shell.closest<HTMLElement>('.project-history-view');
    const size = () => {
      shell.style.width = stack.offsetWidth + 'px';
      shell.style.height = stack.offsetHeight + 'px';
      viewport?.style.setProperty('--history-bar-height', shell.style.height);
    };
    size();
    const observer = new ResizeObserver(size);
    observer.observe(stack);
    return () => {
      observer.disconnect();
      viewport?.style.removeProperty('--history-bar-height');
      shell.style.removeProperty('width');
      shell.style.removeProperty('height');
    };
  }, [visible]);
  return (
    <div className="history-floating">
      <div className="history-bar" ref={bar}>
        <div className="history-bar-content" ref={contents}>
          {notices}
          {panel ? (
            <div className="history-panel" data-panel={panel}>
              <button
                type="button"
                className="history-back"
                title="Back to review tools (Esc)"
                aria-label="Back to review tools"
                aria-keyshortcuts="Escape"
                autoFocus={panel !== 'commit'}
                onClick={onBack}
              >
                <ChevronLeft size={17} aria-hidden />
              </button>
              {children}
            </div>
          ) : (
            <div className="history-toolbar" role="toolbar" aria-label="Review tools">
              {tools}
            </div>
          )}
        </div>
        <ToolbarGrip bar={bar} active={visible} label="Move review toolbar" />
      </div>
    </div>
  );
}
