'use client';

import { useId, useRef, useState } from 'react';
import { RotateCcw } from 'lucide-react';
import { defaultModelTransparency, type ModelTransparency } from '@/lib/model-transparency';
import { saveModelTransparency, useModelTransparency } from './useModelTransparency';
import { guardButtonActivation } from './button-activation';
import {
  isModelPreviewBudgetValue,
  modelPreviewBudgetRanges,
  type ModelPreviewBudgetField,
} from '@/lib/model-preview-limits';
import { setModelPreviewBudget, useModelPreviewBudget } from './useModelPreviewBudget';

const fields = [
  ['surfaceVertices', 'Surface vertices per operation'],
  ['componentInstances', 'Detailed model instances'],
  ['componentCoordinates', 'Detailed model coordinate values'],
] as const satisfies readonly [ModelPreviewBudgetField, string][];

const transparencyRows = [
  ['highlighted', 'Highlighted parts'],
  ['other', 'Other parts'],
  ['copper', 'Copper layers'],
] as const;

export function ModelTransparencySettings() {
  const transparency = useModelTransparency();
  const [error, setError] = useState('');
  const heading = useId();
  function save(next: ModelTransparency) {
    try {
      saveModelTransparency(next);
      setError('');
    } catch {
      setError('Highlight transparency could not be saved.');
    }
  }
  return (
    <section
      role="group"
      aria-labelledby={heading}
      aria-description="Applies to Tags and Nets in Assembly."
      className="model-transparency"
      data-edit-action
    >
      <div className="model-transparency-heading">
        <h4 id={heading} className="settings-group-heading">
          Highlight transparency
        </h4>
        <button
          type="button"
          className="icon-button"
          aria-label="Reset highlight transparency"
          title="Reset highlight transparency"
          disabled={transparencyRows.every(
            ([key]) => transparency[key] === defaultModelTransparency[key],
          )}
          onKeyDown={guardButtonActivation}
          onClick={() => save(defaultModelTransparency)}
        >
          <RotateCcw size={15} aria-hidden />
        </button>
      </div>
      <div className="appearance-card appearance-group">
        {transparencyRows.map(([key, label]) => {
          const value = transparency[key] + '%';
          return (
            <label key={key} className="appearance-row">
              <span>{label}</span>
              <span className="appearance-range">
                <input
                  type="range"
                  aria-label={label + ' transparency'}
                  aria-valuetext={value}
                  min={0}
                  max={100}
                  step={1}
                  value={transparency[key]}
                  onKeyDown={guardButtonActivation}
                  onChange={(event) => save({ ...transparency, [key]: event.target.valueAsNumber })}
                />
                <output aria-hidden>{value}</output>
              </span>
            </label>
          );
        })}
      </div>
      {error && (
        <p role="alert" className="dialog-error">
          {error}
        </p>
      )}
    </section>
  );
}

function BudgetInput({
  field,
  label,
  value,
}: {
  field: ModelPreviewBudgetField;
  label: string;
  value: number;
}) {
  const id = useId();
  const composing = useRef(false);
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState('');
  const { min, max } = modelPreviewBudgetRanges[field];

  function apply(input: HTMLInputElement) {
    const next = input.valueAsNumber;
    if (!isModelPreviewBudgetValue(field, next)) {
      setError(
        `Enter a whole number from ${min.toLocaleString('en-US')} to ${max.toLocaleString('en-US')}.`,
      );
      return;
    }
    try {
      setModelPreviewBudget(field, next);
      setError('');
    } catch {
      setError('The preview limit could not be saved.');
    }
  }

  return (
    <div className="appearance-row">
      <label htmlFor={id}>{label}</label>
      <div className="appearance-number">
        <input
          id={id}
          type="number"
          min={min}
          max={max}
          step={1}
          value={draft ?? value}
          aria-invalid={Boolean(error)}
          aria-describedby={error ? id + '-error' : undefined}
          onChange={(event) => {
            const input = event.currentTarget;
            setDraft(input.value);
            if (!composing.current && !(event.nativeEvent as InputEvent).isComposing) apply(input);
          }}
          onCompositionStart={() => {
            composing.current = true;
          }}
          onCompositionEnd={(event) => {
            composing.current = false;
            setDraft(event.currentTarget.value);
            apply(event.currentTarget);
          }}
          onBlur={() => {
            if (!error && !composing.current) setDraft(null);
          }}
          onKeyDown={(event) => {
            if (
              composing.current ||
              event.nativeEvent.isComposing ||
              event.nativeEvent.keyCode === 229
            )
              return;
            if (event.key === 'Escape' && error) {
              event.preventDefault();
              event.stopPropagation();
              setDraft(null);
              setError('');
            }
          }}
        />
        {error && (
          <small id={id + '-error'} role="alert">
            {error}
          </small>
        )}
      </div>
    </div>
  );
}

export default function ModelPreviewSettings() {
  const budget = useModelPreviewBudget();
  const heading = useId();
  return (
    <section aria-labelledby={heading}>
      <h4 id={heading} className="settings-group-heading">
        Assembly preview
      </h4>
      <div className="appearance-card appearance-group">
        {fields.map(([field, label]) => (
          <BudgetInput key={field} field={field} label={label} value={budget[field]} />
        ))}
      </div>
    </section>
  );
}
