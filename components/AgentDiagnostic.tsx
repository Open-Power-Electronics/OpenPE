'use client';
import { ChevronRight } from 'lucide-react';
import { memo } from 'react';

function responseSummary(text: string) {
  const firstLine = text
    .trimStart()
    .split(/[\r\n]/, 1)[0]
    .trimEnd();
  if (/\b(?:ECONNRESET|socket hang up)\b/i.test(firstLine))
    return 'The connection to the model was interrupted.';
  const characters = Array.from(firstLine);
  return characters.length > 160 ? characters.slice(0, 160).join('') + '…' : firstLine;
}

export default memo(function AgentDiagnostic({
  text,
  label,
  compact = false,
}: {
  text: string;
  label: string;
  compact?: boolean;
}) {
  const reader = (
    <div
      className="message-error agent-diagnostic-text"
      role="region"
      aria-label={label}
      tabIndex={0}
    >
      <span role={compact ? undefined : 'status'}>{text}</span>
    </div>
  );
  if (compact)
    return (
      <details className="agent-response-diagnostic">
        <summary
          aria-description={label}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing || event.keyCode === 229) event.preventDefault();
          }}
        >
          <span role="status">{responseSummary(text) || 'The response ended early.'}</span>
          <ChevronRight size={14} aria-hidden="true" />
        </summary>
        <div className="agent-diagnostic">{reader}</div>
      </details>
    );
  return (
    <div className="agent-diagnostic">
      <div className="agent-diagnostic-header">{label}</div>
      {reader}
    </div>
  );
});
