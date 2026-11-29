import type { ReactNode } from 'react';

export default function AgentTable({ children }: { children: ReactNode }) {
  return (
    <div className="agent-table-block">
      <div className="message-table" role="region" aria-label="Response table" tabIndex={0}>
        <table>{children}</table>
      </div>
    </div>
  );
}
