'use client';

import { Cuboid } from 'lucide-react';
import { guardButtonActivation } from '../button-activation';

const modelViews = [
  ['top', 'Top'],
  ['left', 'Left'],
  ['back', 'Back'],
  ['isometric', 'Isometric'],
  ['front', 'Front'],
  ['right', 'Right'],
  ['bottom', 'Bottom'],
] as const;
export type ModelView = (typeof modelViews)[number][0];

// Clockwise around the isometric projection.
const faceAngles = { top: 0, back: 60, right: 120, bottom: 180, front: 240, left: 300 };
const isometricFaces = ['top', 'front', 'right'] as const;

function ModelViewIcon({ view }: { view: ModelView }) {
  const faces = view === 'isometric' ? isometricFaces : [view];
  return (
    <svg
      aria-hidden="true"
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinejoin="round"
      strokeLinecap="round"
    >
      <path
        d="M12 2.5 20.25 7.25v9.5L12 21.5 3.75 16.75v-9.5ZM3.75 7.25 12 12l8.25-4.75M12 12v9.5"
        transform={`rotate(${faceAngles[faces[0]]} 12 12)`}
        opacity=".65"
      />
      {faces.map((face) => (
        <g key={face} transform={`rotate(${faceAngles[face]} 12 12)`}>
          <path
            className="model-view-face"
            data-face={face}
            d="M12 2.5 20.25 7.25 12 12 3.75 7.25Z"
            fill="currentColor"
          />
        </g>
      ))}
    </svg>
  );
}

export const modelViewDirections = {
  top: [0, 0, 1],
  bottom: [0, 0, -1],
  front: [0, -1, 0],
  back: [0, 1, 0],
  left: [-1, 0, 0],
  right: [1, 0, 0],
  isometric: [1, -1, 1],
} as const satisfies Record<ModelView, readonly [number, number, number]>;

export function ModelViewPresets({
  ready,
  onView,
  label = 'View presets',
}: {
  ready: boolean;
  onView: (view: ModelView) => void;
  label?: string;
}) {
  return (
    <div className="model-view-controls" role="group" aria-label={label} data-edit-action>
      {modelViews.map(([view, label]) => (
        <button
          key={view}
          type="button"
          className="editor-visibility-name"
          data-model-view={view}
          style={{ gridArea: view }}
          aria-label={`${label} view`}
          disabled={!ready}
          onKeyDown={guardButtonActivation}
          onClick={() => onView(view)}
        >
          <ModelViewIcon view={view} />
          <span>{label}</span>
        </button>
      ))}
    </div>
  );
}

export function ModelProjectionToggle({
  ready,
  orthographic,
  onOrthographicChange,
}: {
  ready: boolean;
  orthographic: boolean;
  onOrthographicChange: (orthographic: boolean) => void;
}) {
  return (
    <button
      type="button"
      className="editor-visibility-name"
      aria-label="Orthographic projection"
      title="Orthographic projection"
      aria-pressed={orthographic}
      onKeyDown={guardButtonActivation}
      disabled={!ready}
      onClick={() => onOrthographicChange(!orthographic)}
    >
      <Cuboid size={16} aria-hidden />
      <span>Ortho</span>
    </button>
  );
}
