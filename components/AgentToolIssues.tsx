import type { AgentToolActivity } from '@/lib/agent-tool-activity';

export function summarizeToolIssues(entries: readonly AgentToolActivity[]) {
  let failed = 0;
  let undelivered = 0;
  for (const entry of entries) {
    if (entry.status === 'failed') failed++;
    if (entry.deliveryError) undelivered++;
  }
  if (!failed && !undelivered) return undefined;
  const labels = [];
  if (failed) labels.push(`${failed} ${failed === 1 ? 'tool failed' : 'tools failed'}`);
  if (undelivered)
    labels.push(`${undelivered} result delivery ${undelivered === 1 ? 'error' : 'errors'}`);
  return { count: failed + undelivered, label: labels.join(', ') };
}

export type ToolIssues = NonNullable<ReturnType<typeof summarizeToolIssues>>;

export default function AgentToolIssues({ issues, id }: { issues: ToolIssues; id?: string }) {
  return (
    <span
      className="agent-tool-issues"
      id={id}
      role="img"
      aria-label={issues.label}
      title={issues.label}
    >
      <span aria-hidden="true">
        {issues.count} tool {issues.count === 1 ? 'issue' : 'issues'}
      </span>
    </span>
  );
}
