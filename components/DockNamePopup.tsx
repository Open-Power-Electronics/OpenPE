'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

type DockNameTarget = { title: string; x: number; y: number };

export function useDockName(enabled: boolean) {
  const [target, setTarget] = useState<DockNameTarget | null>(null);
  function showName(title: string, element: HTMLElement) {
    if (!enabled) return;
    const bounds = element.getBoundingClientRect();
    setTarget({
      title,
      x: bounds.right + 10,
      y: Math.max(32, Math.min(window.innerHeight - 32, bounds.top + bounds.height / 2)),
    });
  }
  useEffect(() => {
    if (!target) return;
    const hide = () => setTarget(null);
    if (!enabled) return hide();
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') hide();
    };
    window.addEventListener('resize', hide);
    window.addEventListener('scroll', hide, true);
    document.addEventListener('keydown', key);
    return () => {
      window.removeEventListener('resize', hide);
      window.removeEventListener('scroll', hide, true);
      document.removeEventListener('keydown', key);
    };
  }, [target, enabled]);
  return { target, showName, hideName: () => setTarget(null) };
}

export default function DockNamePopup({
  target,
  enabled,
}: {
  target: DockNameTarget | null;
  enabled: boolean;
}) {
  const [shown, setShown] = useState<DockNameTarget | null>(null);
  const [visible, setVisible] = useState(false);
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  const content = useRef<HTMLSpanElement>(null);

  useLayoutEffect(() => {
    let delay: ReturnType<typeof setTimeout> | undefined;
    let removal: ReturnType<typeof setTimeout> | undefined;
    let frame: number | undefined;
    if (!enabled) {
      setShown(null);
      setVisible(false);
    } else if (target) {
      const reveal = () => {
        setShown(target);
        frame = requestAnimationFrame(() => setVisible(true));
      };
      // Adjacent entries share the existing surface; only the first reveal waits.
      if (shown) reveal();
      else delay = setTimeout(reveal, 80);
    } else if (shown) {
      delay = setTimeout(() => {
        setVisible(false);
        removal = setTimeout(() => setShown(null), 280);
      }, 70);
    }
    return () => {
      clearTimeout(delay);
      clearTimeout(removal);
      if (frame !== undefined) cancelAnimationFrame(frame);
    };
  }, [target, enabled]);

  useLayoutEffect(() => {
    const label = content.current;
    if (!label || !enabled || !shown) return;
    const observer = new ResizeObserver(([entry]) => {
      const { inlineSize, blockSize } = entry.borderBoxSize[0];
      const next = { width: Math.round(inlineSize) + 26, height: Math.round(blockSize) + 18 };
      setSize((previous) =>
        previous &&
        Math.abs(previous.width - next.width) < 0.5 &&
        Math.abs(previous.height - next.height) < 0.5
          ? previous
          : next,
      );
    });
    observer.observe(label, { box: 'border-box' });
    return () => observer.disconnect();
  }, [shown?.title, enabled]);

  if (!enabled || !shown) return null;
  const inset = (size?.height ?? 0) / 2 + 8;
  return createPortal(
    <div
      role="tooltip"
      aria-hidden={!visible}
      className="dock-name-popup"
      data-agent-private
      data-visible={visible}
      style={{
        left: shown.x,
        top: `clamp(${inset}px, ${shown.y}px, 100dvh - ${inset}px)`,
        width: size?.width,
        height: size?.height,
      }}
    >
      <span ref={content} className="dock-name-popup-label">
        {shown.title}
      </span>
    </div>,
    document.body,
  );
}
