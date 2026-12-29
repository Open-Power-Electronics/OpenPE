'use client';
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react';
import { RotateCw } from 'lucide-react';
import type { MeshData } from './model-mesh';
import type { ModelPreviewScene } from './model-preview-scene';
import { api } from '@/lib/bridge';
import { isLibraryAssetUnavailable, onlineFootprintLibrary } from '@/lib/library/catalog';
import { previewAccept, readPreviewResponse, type PreviewProgress } from '@/lib/library/preview-response';
import type { LoadingProgress } from '@/lib/loading-progress';
import type { FootprintModel } from '@/lib/pcb/board';
import { footprintModels } from '@/lib/pcb/models';
import { quote, type SExpr } from '@/lib/kicad/sexpr';
import WorkspaceLoading from '../WorkspaceLoading';
import LibraryPreviewFit from '../library/LibraryPreviewFit';

type LibraryMesh = {
  meshes: MeshData[];
  model?: { path: string; offset?: SExpr; scale?: SExpr; rotate?: SExpr };
};

async function readLibraryMesh(
  id: string, index: number, signal: AbortSignal, onProgress: PreviewProgress,
): Promise<LibraryMesh> {
  const response = await api(`library-model?id=${encodeURIComponent(id)}&index=${index}`, {
    signal,
    headers: { Accept: previewAccept },
  });
  return readPreviewResponse(response, signal, onProgress);
}

export default function ModelPreview({
  id = '',
  index = 0,
  load,
  model,
  active = true,
  onUnavailable,
  onReady,
}: {
  id?: string;
  index?: number;
  load?: (signal: AbortSignal) => Promise<MeshData[]>;
  model?: FootprintModel;
  active?: boolean;
  onUnavailable?: (message: string) => void;
  onReady?: () => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const currentModel = useRef(model);
  currentModel.current = model;
  const libraryPlacement = useRef<FootprintModel | undefined>(undefined);
  const scene = useRef<ModelPreviewScene | null>(null);
  const isActive = useRef(active);
  const [status, setStatus] = useState('Loading 3D model…');
  const [progress, setProgress] = useState<LoadingProgress>();
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const reportUnavailable = useEffectEvent((message: string) => onUnavailable?.(message));
  const reportReady = useEffectEvent(() => onReady?.());
  useLayoutEffect(() => {
    isActive.current = active;
    scene.current?.setActive(active);
  }, [active]);
  useEffect(() => {
    scene.current?.setModel(model ?? libraryPlacement.current);
  }, [model]);
  useEffect(() => {
    const control = new AbortController();
    libraryPlacement.current = undefined;
    setStatus('Loading 3D model…');
    setProgress(undefined);
    setFailed(false);
    void (async () => {
      const mesh = load
        ? load(control.signal).then((meshes): LibraryMesh => ({ meshes }))
        : readLibraryMesh(id, index, control.signal, setProgress);
      const [data, attach] = await Promise.all([
        mesh,
        import('./model-preview-scene').then(async (viewer) => {
          // Keep the device lazy for local selection changes and hidden previews.
          if (load || !onlineFootprintLibrary(id) || !isActive.current) await mesh;
          return viewer.prepareModelPreview(control.signal);
        }),
      ]);
      const { meshes, model: reference } = data;
      if (control.signal.aborted || !host.current) return;
      if (!meshes.length) {
        const message = 'This model has no preview geometry.';
        reportUnavailable(message);
        throw new Error(message);
      }
      if (reference) {
        const { path, offset, scale, rotate } = reference;
        const pose = [offset, scale, rotate].filter((node) => node !== undefined);
        libraryPlacement.current = footprintModels([
          'footprint',
          '""',
          ['model', quote(path), ...pose],
        ])[0];
      }
      scene.current = attach(
        host.current,
        meshes,
        currentModel.current ?? libraryPlacement.current,
        {
          ready: () => {
            setStatus('');
            reportReady();
          },
          failed: (message) => {
            setStatus(message);
            setFailed(true);
          },
        },
      );
      scene.current.setActive(isActive.current);
    })().catch((e) => {
      if (!control.signal.aborted) {
        control.abort();
        if (isLibraryAssetUnavailable(e)) reportUnavailable(e.message);
        setStatus((e as Error).message);
        setFailed(true);
      }
    });
    return () => {
      control.abort();
      scene.current?.dispose();
      scene.current = null;
    };
  }, [id, index, load, retry]);
  return (
    <div
      className="model-preview"
      aria-label="Interactive 3D model"
      aria-busy={!!status && !failed}
    >
      <div className="model-preview-canvas" ref={host} />
      {status ? (
        <div className="model-preview-status" role={failed ? 'alert' : undefined}>
          {failed ? <span>{status}</span> : (
            <WorkspaceLoading panel label={status} progress={progress}
              detail={progress && 'Downloading STEP file'} />
          )}
          {failed && (
            <button
              type="button"
              className="dialog-button secondary"
              onClick={() => setRetry((v) => v + 1)}
            >
              <RotateCw size={14} />
              Retry preview
            </button>
          )}
        </div>
      ) : (
        <LibraryPreviewFit kind="model" onFit={() => scene.current?.fit()} />
      )}
      {!status && model?.hidden && <span className="model-preview-hidden">Model hidden</span>}
    </div>
  );
}
