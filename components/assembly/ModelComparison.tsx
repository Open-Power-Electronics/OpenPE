'use client';

import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { modelCadFromProject } from '@/lib/assembly/cad/geometry';
import { serializeProject, type Project } from '@/lib/project/model';
import { ComparisonPane, type ComparisonProps } from '../project/ComparisonView';
import { movePhase, pressAt, travel } from '../project/history-playback';
import { projectAssemblyMaskColor, projectSchematicSymbols } from '@/lib/kicad/project';
import PCBModelPreview, { type PCB3DViewState } from './PCBModelPreview';
import type { ModelCheckReport } from './model-checks';

type View = { project: Project; split: boolean };

const Preview = memo(function Preview({
  view,
  fileId,
  active,
  onPrepared,
  motion,
  previous,
}: {
  view: View;
  motion?: ComparisonProps['motion'];
  previous: Project;
  fileId?: string;
  active: boolean;
  onPrepared: (view: View | null) => void;
}) {
  const { project, split } = view;
  const single = useRef<PCB3DViewState | null>(null);
  const pair = useRef<PCB3DViewState | null>(null);
  const modelCad = useMemo(() => modelCadFromProject(project), [project]);
  const cadMotion = useMemo(() => {
    const from = motion && modelCadFromProject(previous);
    if (!motion || !from) return;
    return {
      from,
      attach(draw: (t: number, selected: boolean) => void) {
        const clearDetail = motion.clock.describe(motion.id, movePhase);
        const stop = motion.clock.watch(motion.id, (p) => {
          draw(travel(p), p >= pressAt && p < 0.87);
        });
        return () => {
          stop();
          clearDetail();
        };
      },
    };
  }, [motion, previous]);
  const schematic = useMemo(() => projectSchematicSymbols(project), [project]);
  const checks = useCallback(
    ({ state }: ModelCheckReport) => onPrepared(state === 'loading' ? null : view),
    [view, onPrepared],
  );
  return project.pcb ? (
    <PCBModelPreview
      key={split ? 'pair' : 'single'}
      board={project.pcb}
      defaultMaskColor={projectAssemblyMaskColor(project.nativeFiles)}
      schematic={schematic}
      modelCad={modelCad}
      cadMotion={cadMotion}
      projectSource={serializeProject(project)}
      fileId={fileId}
      viewState={split ? pair : single}
      onModelChecksChange={checks}
      active={active}
      visible={active}
      readOnly
      grid={false}
      sidebarVisible={false}
    />
  ) : (
    <div className="compare-sheet-missing">PCB layout not present in this version.</div>
  );
});

export default function ModelComparison({
  active,
  split,
  before,
  after,
  beforeLabel,
  afterLabel,
  fileId,
  motion,
  onReady,
}: ComparisonProps & { fileId?: string }) {
  const left = useMemo(() => ({ project: before, split }), [before, split]);
  const right = useMemo(() => ({ project: after, split }), [after, split]);
  const [preparedLeft, setPreparedLeft] = useState<View | null>(null);
  const [preparedRight, setPreparedRight] = useState<View | null>(null);
  const ready =
    (!split || !before.pcb || preparedLeft === left) && (!after.pcb || preparedRight === right);
  useEffect(() => {
    if (active) onReady?.(ready);
  }, [active, ready, onReady]);
  return (
    <section className="model-comparison" data-split={split} aria-label="Assembly comparison">
      <div className="schematic-compare-panes">
        {(
          [
            { view: left, label: beforeLabel, side: 'Before', onPrepared: setPreparedLeft },
            { view: right, label: afterLabel, side: 'After', onPrepared: setPreparedRight },
          ] as const
        )
          .slice(split ? 0 : 1)
          .map(({ view, label, side, onPrepared }) => (
            <ComparisonPane key={side} side={side === 'Before' ? 'left' : 'right'}>
              <section
                className="schematic-compare-pane"
                aria-label={`${side} assembly`}
                aria-description={label}
              >
                <Preview
                  view={view}
                  fileId={fileId}
                  active={active}
                  onPrepared={onPrepared}
                  previous={before}
                  motion={motion}
                />
              </section>
            </ComparisonPane>
          ))}
      </div>
    </section>
  );
}
