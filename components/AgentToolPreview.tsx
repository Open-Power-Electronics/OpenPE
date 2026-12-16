'use client';
import type { ToolPreview } from '@/lib/agent-tool-activity';
import { Info } from 'lucide-react';

type JsonValue = null | boolean | number | string | JsonObject | JsonValue[];
type JsonObject = { [name: string]: JsonValue };

function JsonValueView({ value }: { value: JsonValue }) {
  if (value === null || typeof value !== 'object') {
    return (
      <span className="tool-json-value" data-kind={value === null ? 'null' : typeof value}>
        {value === '' ? '""' : String(value)}
      </span>
    );
  }
  const array = Array.isArray(value);
  const entries = Object.entries(value);
  if (!entries.length) return <span className="tool-json-value">{array ? '[]' : '{}'}</span>;
  return (
    <dl className="tool-json-fields">
      {entries.map(([key, child]) => (
        <div
          key={key}
          className="tool-json-field"
          data-nested={(child !== null && typeof child === 'object') || undefined}
        >
          <dt>{array ? `[${key}]` : key || '""'}</dt>
          <dd>
            <JsonValueView value={child} />
          </dd>
        </div>
      ))}
    </dl>
  );
}

function readableJson(text: string): JsonValue | undefined {
  // Keep exceptionally large retained command captures in a single bounded reader.
  if (text.length > 32_000) return undefined;
  try {
    return JSON.parse(text) as JsonValue;
  } catch {
    return undefined;
  }
}

export default function AgentToolPreview({
  label,
  heading,
  preview,
}: {
  label: string;
  heading: 'Arguments' | 'Results';
  preview: ToolPreview;
}) {
  const value = readableJson(preview.text);
  return (
    <section className="tool-preview" role="group" aria-label={`${label} details`}>
      <div className="tool-preview-title">
        <span>{heading}</span>
        {preview.truncated && (
          <span className="tool-preview-limit">
            <Info size={13} aria-hidden="true" />
            Preview truncated
          </span>
        )}
      </div>
      {value === undefined ? (
        <pre className="tool-preview-reader" tabIndex={0} aria-label={label}>
          {preview.text}
        </pre>
      ) : (
        <div
          className="tool-preview-reader tool-preview-structured"
          role="region"
          aria-label={label}
          tabIndex={0}
        >
          <JsonValueView value={value} />
        </div>
      )}
    </section>
  );
}
