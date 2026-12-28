'use client';

import { useRef, useState, type PointerEvent } from 'react';
import {
  lightRotations,
  renderSampleCounts,
  renderScales,
  type ModelRenderSettings,
} from './model-render-settings';
import ModelViewRuler from '../ModelViewRuler';
import { CadError } from '../../OperationNotice';
import Select from '../../Select';
import { saveModelRenderSettings, useModelRenderSettings } from './useModelRenderSettings';

const parameters = {
  samples: { name: 'Samples per pixel', short: 'Samples', values: renderSampleCounts, unit: '' },
  scale: { name: 'Resolution scale', short: 'Scale', values: renderScales, unit: '×' },
  rotation: { name: 'Light rotation', short: 'Rotation', values: lightRotations, unit: '°' },
};

type Field = keyof typeof parameters;

export function RenderParameter({
  field,
  settings,
  disabled = false,
  onChange,
}: {
  field: Field;
  settings: ModelRenderSettings;
  disabled?: boolean;
  onChange: (changes: Partial<ModelRenderSettings>) => void;
}) {
  const { name, values, unit } = parameters[field];
  return (
    <div className="appearance-row">
      <span>{name}</span>
      <Select
        label={name}
        value={String(settings[field])}
        disabled={disabled}
        options={values.map((n) => ({ value: String(n), label: String(n) + unit }))}
        onChange={(value) => onChange({ [field]: Number(value) })}
      />
    </div>
  );
}

function RenderRuler({
  field,
  value,
  onCommit,
}: {
  field: Field;
  value: number;
  onCommit: (value: number) => void;
}) {
  const { name, short, values, unit } = parameters[field];
  const last = values.length - 1;
  const [preview, setPreview] = useState<number | null>(null);
  const pointer = useRef<number | null>(null);
  const index = preview ?? values.findIndex((n) => n === value);
  const text = String(values[index]) + unit;

  // Map pointer movement to the existing discrete stops. Only a completed
  // drag should invalidate the renderer's accumulated samples.
  function stop(event: PointerEvent<HTMLInputElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    const fraction = (event.clientX - rect.left) / rect.width;
    return Math.round(Math.max(0, Math.min(1, fraction)) * last);
  }
  function cancel() {
    pointer.current = null;
    setPreview(null);
  }
  function commit(next: number) {
    if (values[next] !== value) onCommit(values[next]);
  }

  return (
    <ModelViewRuler
      label={short}
      divisions={last}
      majorEvery={field === 'rotation' ? 6 : 1}
      max={last}
      value={index}
      readout={
        <span className="model-view-value" aria-hidden>
          {text}
        </span>
      }
      aria-label={name}
      aria-valuetext={text}
      onPointerDown={(event) => {
        if (!event.isPrimary || event.button !== 0 || pointer.current !== null) return;
        event.preventDefault();
        event.currentTarget.focus({ preventScroll: true });
        event.currentTarget.setPointerCapture(event.pointerId);
        pointer.current = event.pointerId;
        setPreview(stop(event));
      }}
      onPointerMove={(event) => {
        if (pointer.current === event.pointerId) setPreview(stop(event));
      }}
      onPointerUp={(event) => {
        if (pointer.current !== event.pointerId) return;
        cancel();
        commit(stop(event));
      }}
      onLostPointerCapture={cancel}
      onPointerCancel={cancel}
      onBlur={cancel}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) {
          event.preventDefault();
          event.stopPropagation();
        } else if (pointer.current !== null && event.key !== 'Tab') {
          event.preventDefault();
          event.stopPropagation();
          if (event.key === 'Escape') cancel();
        }
      }}
      onChange={(event) => {
        if (pointer.current === null) commit(event.currentTarget.valueAsNumber);
      }}
    />
  );
}

export default function ModelRenderControls() {
  const settings = useModelRenderSettings();
  const [error, setError] = useState('');
  if (!settings)
    return <CadError message="Could not read Render settings. Reset them in Settings → Render." />;
  function change(patch: Partial<ModelRenderSettings>) {
    if (!settings) return;
    try {
      saveModelRenderSettings({ ...settings, ...patch });
      setError('');
    } catch {
      setError('Could not save Render settings. Try again.');
    }
  }
  return (
    <>
      {(['samples', 'scale', 'rotation'] as const).map((field) => (
        <RenderRuler
          key={field}
          field={field}
          value={settings[field]}
          onCommit={(value) => change({ [field]: value })}
        />
      ))}
      <CadError message={error} />
    </>
  );
}
