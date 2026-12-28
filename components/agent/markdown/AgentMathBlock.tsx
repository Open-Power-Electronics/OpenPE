'use client';
import type { ReactNode } from 'react';

export default function AgentMathBlock({ children }: { children: ReactNode }) {
  return (
    <div className="agent-math-block">
      <div className="agent-math-scroll" role="region" aria-label="Formula" tabIndex={0}>
        {children}
      </div>
    </div>
  );
}
