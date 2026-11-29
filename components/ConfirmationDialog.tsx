import { FileText, LoaderCircle, RotateCcw, Save, Trash2 } from 'lucide-react';
import Dialog from './Dialog';

export type ConfirmationKind =
  'close' | 'close-project' | 'remove-schematic' | 'discard-source' | 'discard-file';

const draftActions = {
  'remove-schematic': { title: 'Remove schematic?', label: 'Remove', Icon: Trash2 },
  'discard-source': { title: 'Discard Source changes?', label: 'Discard', Icon: RotateCcw },
  'discard-file': { title: 'Discard file changes?', label: 'Discard', Icon: RotateCcw },
} as const;

export default function ConfirmationDialog({
  kind,
  documentTitle,
  busy,
  error,
  onCancel,
  onConfirm,
}: {
  kind: ConfirmationKind;
  documentTitle?: string;
  busy: boolean;
  error: string;
  onCancel: () => void;
  onConfirm: (saveFirst?: boolean) => Promise<void>;
}) {
  const action = kind === 'close' || kind === 'close-project' ? null : draftActions[kind];
  const Icon = action?.Icon ?? Save;
  return (
    <Dialog
      compact
      title={action?.title ?? 'Save changes?'}
      icon={<Icon size={20} />}
      busy={busy}
      onClose={onCancel}
      footer={
        <>
          <button
            className="dialog-button secondary"
            data-autofocus
            disabled={busy}
            onClick={onCancel}
          >
            Cancel
          </button>
          {action ? (
            <button
              className="dialog-button primary"
              disabled={busy}
              onClick={() => void onConfirm()}
            >
              {busy ? <LoaderCircle className="spin" size={15} /> : <Icon size={15} />}
              {action.label}
            </button>
          ) : (
            <div className="dialog-footer-actions">
              <button
                className="dialog-button quiet"
                disabled={busy}
                onClick={() => void onConfirm()}
              >
                Discard
              </button>
              <button
                className="dialog-button primary"
                disabled={busy}
                onClick={() => void onConfirm(true)}
              >
                {busy ? <LoaderCircle className="spin" size={15} /> : <Save size={15} />}
                Save
              </button>
            </div>
          )}
        </>
      }
    >
      <div className="dialog-document">
        <FileText size={20} />
        <span>
          <strong>{documentTitle}</strong>
        </span>
      </div>
      {kind === 'remove-schematic' && <p>You can restore this schematic with Undo.</p>}
      {kind === 'discard-source' && <p>This discards pending edits in all native Source files.</p>}
      {error && (
        <p className="dialog-error" role="alert">
          {error}
        </p>
      )}
    </Dialog>
  );
}
