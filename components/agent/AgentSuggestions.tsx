import { guardButtonActivation } from '../button-activation';

const examples = [
  'Design a buck converter from 12 V to 5 V for a 1 A load.',
  'Design a bridge rectifier and size its smoothing capacitor.',
  'Size an RC filter for 20 kHz PWM and estimate settling time.',
];

const projectPrompts = [
  'Explain each circuit stage, from input to output.',
  'Trace power and return paths by net name and part reference.',
  'Flag likely wiring errors and show how to check each one.',
];

const refinements = [
  'Outline the proposed changes. Wait for my approval to edit.',
  'Compare two approaches and explain which fits best.',
  'Show your assumptions, equations, values and units.',
];

export default function AgentSuggestions({
  hasDesign,
  hasAttachments,
  draft,
  maxLength,
  onChoose,
}: {
  hasDesign: boolean;
  hasAttachments: boolean;
  draft: string;
  maxLength: number;
  onChoose: (value: string) => void;
}) {
  const refining = Boolean(draft || hasAttachments);
  const prompts = refining ? refinements : hasDesign ? projectPrompts : examples;
  const heading = refining
    ? 'Add to draft'
    : hasDesign
      ? 'Ask about this project'
      : 'Start a design';
  const lines = draft.split('\n');
  const insertion = refining ? 'Append to draft' : 'Insert into draft';
  return (
    <div className="chat-welcome" role="group" aria-label={heading}>
      {prompts.map((text) => {
        const added = lines.includes(text);
        const next = added ? draft : draft + (draft && !draft.endsWith('\n') ? '\n' : '') + text;
        const tooLong = next.length > maxLength;
        return (
          <button
            type="button"
            key={text}
            className="suggestion"
            data-added={added || undefined}
            disabled={tooLong}
            aria-description={
              tooLong ? 'Not enough space in the draft' : added ? 'Already in draft' : insertion
            }
            onClick={(event) => {
              if (!tooLong && event.detail <= 1) onChoose(next);
            }}
            onKeyDown={guardButtonActivation}
            onKeyUp={guardButtonActivation}
          >
            <span>{text.replace(/(\d) (V|A|kHz)\b/g, '$1\u00a0$2')}</span>
            <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
              <path
                d={
                  added
                    ? 'm2.5 8 3.5 3.5 7.5-8'
                    : refining
                      ? 'M2 5h6M2 9h3m5-2v7m-3.5-3.5h7'
                      : 'M3 3h4v8m-3-3 3 3 3-3M3 14h10'
                }
              />
            </svg>
          </button>
        );
      })}
    </div>
  );
}
