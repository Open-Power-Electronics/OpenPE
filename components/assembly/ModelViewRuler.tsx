import type { ComponentProps, ReactNode } from 'react';

type Props = {
  label: string;
  divisions: number;
  majorEvery: number;
  max: number;
  value: number;
  readout: ReactNode;
} & Omit<ComponentProps<'input'>, 'type' | 'min' | 'max' | 'step' | 'value'>;

export default function ModelViewRuler({
  label,
  divisions,
  majorEvery,
  max,
  value,
  readout,
  ...input
}: Props) {
  return (
    <div className="model-view-field">
      <span title={input['aria-label']}>{label}</span>
      <div className="model-view-ruler">
        <div className="model-view-ticks" aria-hidden>
          {Array.from({ length: divisions + 1 }, (_, i) => (
            <i
              key={i}
              data-major={i % majorEvery === 0 || i === divisions}
              data-filled={i * max <= value * divisions}
            />
          ))}
        </div>
        <input type="range" min={0} max={max} step={1} value={value} {...input} />
      </div>
      {readout}
    </div>
  );
}
