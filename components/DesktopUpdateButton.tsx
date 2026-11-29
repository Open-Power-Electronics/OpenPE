import { useEffect, useState, useSyncExternalStore, type KeyboardEvent } from 'react';
import { CircleAlert, Download, LoaderCircle, RotateCw } from 'lucide-react';
import type { DesktopUpdate } from '@/lib/bridge';
import Dialog, { hasOpenOverlay } from './Dialog';

let currentUpdate: DesktopUpdate | null = null;
const listeners = new Set<() => void>();

function publish(update: DesktopUpdate | null) {
  if (
    currentUpdate?.version === update?.version &&
    currentUpdate?.phase === update?.phase &&
    currentUpdate?.progress === update?.progress &&
    currentUpdate?.error === update?.error
  )
    return;
  currentUpdate = update;
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const getUpdate = () => currentUpdate;
const getServerUpdate = () => null;

export function watchDesktopUpdates() {
  const bridge = window.openpe;
  if (!bridge) return;
  let active = true;
  let changed = false;
  let unsubscribe: (() => void) | undefined;

  const connect = async () => {
    unsubscribe = bridge.onUpdateChanged((update) => {
      if (!active) return;
      changed = true;
      publish(update);
    });
    const update = await bridge.updateStatus();
    if (active && !changed) publish(update);
  };

  // The cached read covers results sent before the renderer could subscribe.
  void connect().catch(() => {});
  return () => {
    active = false;
    unsubscribe?.();
    publish(null);
  };
}

function preventCompositionActivation(event: KeyboardEvent<HTMLButtonElement>) {
  if (!event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229) return;
  event.preventDefault();
  event.stopPropagation();
}

export default function DesktopUpdateButton() {
  const update = useSyncExternalStore(subscribe, getUpdate, getServerUpdate);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [starting, setStarting] = useState(false);
  const [actionFailed, setActionFailed] = useState(false);
  useEffect(() => {
    if (!dialogOpen) return;
    return window.openpe?.onCloseRequested(() => setDialogOpen(false));
  }, [dialogOpen]);

  async function startUpdate() {
    if (!window.openpe || starting) return;
    setStarting(true);
    setActionFailed(false);
    try {
      await window.openpe.startUpdate();
    } catch {
      setActionFailed(true);
    } finally {
      setStarting(false);
    }
  }

  if (!update) return null;
  const restarting = update.phase === 'restarting';
  const downloading = update.phase === 'downloading' || (update.phase === 'available' && starting);
  const ready = update.phase === 'ready';
  const error = update.error ?? (actionFailed ? 'Could not start the update.' : null);
  const progress =
    downloading && update.progress !== undefined ? Math.floor(update.progress) : undefined;
  const busy = downloading || restarting || starting;
  const title = downloading ? 'Downloading update' : ready ? 'Update ready' : 'Update available';
  let label = `Update to OpenPE ${update.version}`;
  if (restarting) label = 'Restarting OpenPE';
  else if (downloading) label = progress === undefined ? title : `${title} · ${progress}%`;
  else if (ready) label = 'Restart to update';
  else if (error) label = 'Retry update';
  const Icon = busy ? LoaderCircle : error ? CircleAlert : ready ? RotateCw : Download;
  const showDialog = dialogOpen && !restarting && !(ready && starting);

  return (
    <>
      <button
        type="button"
        className="navigation-button rail-button rail-update"
        aria-label={label}
        aria-haspopup="dialog"
        aria-expanded={showDialog}
        disabled={restarting}
        title={label}
        onKeyDown={preventCompositionActivation}
        onKeyUp={preventCompositionActivation}
        onClick={() => {
          if (hasOpenOverlay()) return;
          setDialogOpen(true);
          if (!busy) void startUpdate();
        }}
      >
        <Icon className={busy ? 'spin' : undefined} aria-hidden="true" />
      </button>
      {showDialog && (
        <Dialog
          compact
          maximizable={false}
          title={title}
          icon={<Download size={20} />}
          onClose={() => setDialogOpen(false)}
          footer={
            busy ? undefined : (
              <>
                <button
                  className="dialog-button secondary"
                  type="button"
                  data-autofocus
                  onClick={() => setDialogOpen(false)}
                >
                  Later
                </button>
                <button
                  className="dialog-button primary"
                  type="button"
                  onClick={() => void startUpdate()}
                >
                  {ready ? 'Restart now' : error ? 'Retry' : 'Download and restart'}
                </button>
              </>
            )
          }
        >
          <div className="dialog-document">
            <strong>OpenPE {update.version}</strong>
            {progress !== undefined && (
              <span className="desktop-update-percent" aria-hidden="true">
                {progress}%
              </span>
            )}
          </div>
          {downloading && (
            <>
              <progress
                className="desktop-update-progress"
                aria-label="Download progress"
                max={100}
                value={progress}
              />
              <p>Restarts after any save prompts.</p>
            </>
          )}
          {!busy && error && (
            <p className="dialog-error" role="alert">
              {error}
            </p>
          )}
        </Dialog>
      )}
    </>
  );
}
