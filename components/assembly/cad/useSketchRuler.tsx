'use client';
import ModelCadAction from './ModelCadAction';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { SketchMeasureIcon } from './ModelSketchIcons';
import ModelSketchHeader from './ModelSketchHeader';
import type { Point } from '@/lib/circuit';
import { modelCadSketchContourOutline, modelCadSketchTargets } from '@/lib/assembly/cad/sketch';
import type { ModelCadSketch } from './ModelCadSketchPanel';
import type { SketchMeasurement, SketchOutline } from './ModelSketchOverlay';
import { pickProfile } from './model-cad-machining-sketch';
import { regularHexagon } from './model-cad-parameters';
import { snapSketchTarget, type SketchPointer } from './model-cad-sketch-snaps';
import { PropertyRow } from '../../layout/LayoutPropertyFields';
import styles from './ModelFeatureWorkspace.module.css';

type Mode = 'profile' | 'distance';
type Reading = {
  mode: Mode;
  cursor: SketchPointer | null;
  index?: number;
  start?: SketchPointer;
  end?: SketchPointer;
};
const mm = (v: number) => Number(v.toFixed(3)) + ' mm';
function measurementOutlines(sketch: ModelCadSketch | null): readonly SketchOutline[] {
  if (!sketch) return [];
  if (sketch.outlines) return sketch.outlines;
  return sketch.contours.map((contour, row) => ({
    row,
    role: row === (sketch.selectedContour ?? sketch.contours.length - 1) ? 'selected' : 'cut',
    points: modelCadSketchContourOutline(contour),
    targets: modelCadSketchTargets(contour),
    dimension: {
      position: contour.position,
      size: contour.size,
      diameter: contour.profile.kind === 'circle',
      ...(regularHexagon(contour) && {
        driven: 'width' as const,
        horizontalLabel: 'Across corners',
        verticalLabel: 'Across flats',
      }),
      ...(contour.cornerTreatment && {
        corner: {
          kind: contour.cornerTreatment.kind,
          distance: contour.cornerTreatment.distanceMm,
          index:
            contour.profile.kind === 'rectangle' ? contour.cornerTreatment.corners[0] : undefined,
        },
      }),
    },
  }));
}

/** Measurements live only on this workplane. They never enter a contour or a preview. */
export default function useSketchRuler(sketch: ModelCadSketch | null, focus?: () => void) {
  const [reading, setReading] = useState<Reading | null>(null);
  const down = useRef<{ point: SketchPointer; tolerance: number } | null>(null);
  const active = !!sketch && sketch.phase === 'sketch';
  useLayoutEffect(() => {
    if (!active) {
      setReading(null);
      down.current = null;
    }
  }, [active]);
  const mode = active ? reading?.mode : undefined;
  const outlines = useMemo(() => (mode ? measurementOutlines(sketch) : []), [mode, sketch]);
  const selected = outlines.find((o) => o.role === 'selected');
  const target = reading?.index === undefined ? selected : outlines[reading.index];
  const cursor = reading?.cursor ?? null;
  const start = reading?.start;
  const end = reading?.end ?? (start ? cursor : undefined);
  const overlay: SketchMeasurement | null =
    mode === 'profile'
      ? {
          cursor,
          dimension: target?.dimension,
          points: target?.points,
          editable: target?.row === selected?.row,
        }
      : mode === 'distance'
        ? { cursor, start, end: end ?? undefined }
        : null;
  const [u, v] = sketch?.plane ?? 'XY';
  function choose(mode: Mode) {
    down.current = null;
    setReading({ mode, cursor: null });
    focus?.();
  }
  function close() {
    down.current = null;
    setReading(null);
    focus?.();
  }
  function snap(point: Point, tolerance: number): SketchPointer {
    if (mode !== 'distance') return point;
    return snapSketchTarget(point, tolerance, outlines);
  }
  function move(point: SketchPointer | null) {
    setReading((prev) =>
      prev &&
      (prev.cursor?.x !== point?.x ||
        prev.cursor?.y !== point?.y ||
        prev.cursor?.snapLabel !== point?.snapLabel)
        ? { ...prev, cursor: point }
        : prev,
    );
  }
  function up(point: SketchPointer | null) {
    const gesture = down.current;
    down.current = null;
    if (!point || !gesture || !reading) return;
    if (mode === 'profile') {
      const hit = pickProfile(outlines, point, gesture.tolerance);
      if (hit) setReading({ ...reading, index: outlines.indexOf(hit), cursor: point });
    } else if (!reading.start || reading.end) {
      const moved =
        Math.hypot(gesture.point.x - point.x, gesture.point.y - point.y) > gesture.tolerance / 2;
      setReading({
        mode: 'distance',
        cursor: point,
        start: gesture.point,
        ...(moved && { end: point }),
      });
    } else setReading({ ...reading, end: point, cursor: point });
  }
  const dimension = target?.dimension;
  const panel = mode && (
    <section
      className={styles.measure}
      aria-label="Sketch measurement"
      onKeyDown={(event) => {
        event.stopPropagation();
        if (
          event.key === 'Escape' &&
          !event.nativeEvent.isComposing &&
          event.nativeEvent.keyCode !== 229
        ) {
          event.preventDefault();
          if (start) choose('distance');
          else close();
        }
      }}
    >
      <ModelSketchHeader
        icon={SketchMeasureIcon}
        title="Measure"
        plane={sketch?.plane}
        closeLabel="Close sketch measurement"
        onClose={close}
      />
      <div className={styles.measureBody}>
        <div className="editor-dock-tabs" role="group" aria-label="Measure">
          {(
            [
              ['profile', 'Profile', 'Profile'],
              ['distance', 'Points', 'Two points'],
            ] as const
          ).map(([id, label, name]) => (
            <button
              type="button"
              aria-label={name}
              title={name}
              className="editor-dock-tab"
              key={id}
              aria-pressed={mode === id}
              onClick={() => choose(id)}
            >
              {label}
            </button>
          ))}
        </div>
        {mode === 'profile' ? (
          <>
            {!dimension && <p>Pick a profile edge to inspect its dimensions.</p>}
            {dimension && (
              <div className="layout-property-section">
                <PropertyRow label={'Center ' + u} value={mm(dimension.position.x)} />
                <PropertyRow
                  label={(dimension.root ? 'Root ' : 'Center ') + v}
                  value={mm(
                    dimension.position.y -
                      (dimension.root ? dimension.size.y / 2 - dimension.root : 0),
                  )}
                />
                <PropertyRow
                  label={dimension.horizontalLabel ?? (dimension.diameter ? 'Diameter' : 'Width')}
                  value={mm(dimension.size.x)}
                />
                {!dimension.diameter && (
                  <PropertyRow
                    label={dimension.verticalLabel ?? 'Height'}
                    value={mm(dimension.size.y - (dimension.root ?? 0))}
                  />
                )}
                {dimension.root && <PropertyRow label="Radius" value={mm(dimension.root)} />}
                {dimension.corner && (
                  <PropertyRow
                    label={dimension.corner.kind === 'fillet' ? 'Radius' : 'Chamfer'}
                    value={mm(dimension.corner.distance)}
                  />
                )}
              </div>
            )}
          </>
        ) : (
          <>
            <p>
              {!start
                ? 'Pick the first point.'
                : !reading?.end
                  ? 'Pick the second point.'
                  : 'Pick a new starting point to measure again.'}
            </p>
            {start && end && (
              <div className="layout-property-section">
                <PropertyRow
                  label="Distance"
                  value={mm(Math.hypot(end.x - start.x, end.y - start.y))}
                />
                <PropertyRow label={'Δ' + u} value={mm(end.x - start.x)} />
                <PropertyRow label={'Δ' + v} value={mm(end.y - start.y)} />
              </div>
            )}
            {start && (
              <ModelCadAction
                className="secondary layout-owner-action"
                onClick={() => choose('distance')}
                label="Clear measurement"
              >
                Clear
              </ModelCadAction>
            )}
          </>
        )}
      </div>
    </section>
  );
  return {
    mode,
    overlay,
    panel,
    close,
    choose,
    move,
    snap,
    down: (point: SketchPointer | null, tolerance: number) => {
      down.current = point ? { point, tolerance } : null;
    },
    up,
    cancelPointer: () => {
      down.current = null;
    },
    confirm: () => {
      // Include a pending pointer move even when Enter arrives before the next paint.
      setReading((current) => {
        if (current?.mode !== 'distance' || !current.cursor) return current;
        const { cursor } = current;
        return current.start && !current.end
          ? { ...current, end: cursor }
          : { mode: 'distance', cursor, start: cursor };
      });
    },
    toggle: () =>
      mode
        ? close()
        : choose(sketch?.contours.length || sketch?.outlines?.length ? 'profile' : 'distance'),
    escape: () => (start ? choose('distance') : close()),
  };
}
