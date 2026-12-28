'use client';
import { useState, type ReactNode } from 'react';
import { LoaderCircle } from 'lucide-react';

export default function AgentToolStatusIcon({
  pending,
  animateEntry = false,
  children,
}: {
  pending: boolean;
  animateEntry?: boolean;
  children?: ReactNode;
}) {
  const [firstSpin, setFirstSpin] = useState(animateEntry);
  if (firstSpin && !animateEntry) setFirstSpin(false);
  if (!pending && !firstSpin && !children) return null;
  return (
    <span className="tool-status-icon" data-entry={firstSpin || undefined} aria-hidden="true">
      <span className="tool-status-current">
        {pending ? <LoaderCircle size={13} className="agent-spinner" /> : children}
      </span>
      {firstSpin && (
        <LoaderCircle
          size={13}
          className="agent-spinner tool-status-entry"
          onAnimationEnd={() => setFirstSpin(false)}
        />
      )}
    </span>
  );
}
