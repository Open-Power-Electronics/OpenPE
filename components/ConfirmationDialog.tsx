import { FileText, RotateCcw, Save } from 'lucide-react';
import type { CloseChoice } from '@/lib/workspace-close';
import Dialog from './Dialog';
import FooterAction from './FooterAction';

export type ConfirmationKind = 'close' | 'close-project' | 'discard-source' | 'discard-file';

const draftActions = {
  'discard-source': { title: 'Discard Source changes?', label: 'Discard', Icon: RotateCcw },
  'discard-file': { title: 'Discard file changes?', label: 'Discard', Icon: RotateCcw },
} as const;

export default function ConfirmationDialog({
  kind,
  documentTitle,
  pendingAction,
  error,
  onCancel,
  onConfirm,
}: {
  kind: ConfirmationKind;
  documentTitle?: string;
  pendingAction: CloseChoice | null;
  error: string;
  onCancel: () => void;
  onConfirm: (saveFirst?: boolean) => Promise<void>;
}) {
  const action = kind === 'close' || kind === 'close-project' ? null : draftActions[kind];
  const Icon = action?.Icon ?? Save;
  const busy = pendingAction !== null;
  const footerActions = (
    <>
      <FooterAction
        label={action ? 'Cancel' : 'Discard'}
        variant="secondary"
        data-autofocus={action ? true : undefined}
        busy={!action && pendingAction === 'discard'}
        busyLabel="Closing…"
        disabled={busy}
        onClick={action ? onCancel : () => void onConfirm(false)}
      />
      <FooterAction
        label={action?.label ?? 'Save'}
        busy={pendingAction === (action ? 'discard' : 'save')}
        busyLabel={action ? 'Discarding…' : 'Saving…'}
        disabled={busy}
        onClick={() => void onConfirm(action ? undefined : true)}
      />
    </>
  );
  return (
    <Dialog
      compact
      title={action?.title ?? 'Save changes?'}
      icon={<Icon size={20} />}
      busy={busy}
      onClose={onCancel}
      footer={
        action ? footerActions : <div className="save-confirmation-actions">{footerActions}</div>
      }
    >
      <div className="dialog-document">
        <FileText size={20} />
        <span>
          <strong>{documentTitle}</strong>
        </span>
      </div>
      {kind === 'discard-source' && <p>This discards pending edits in all native Source files.</p>}
      {kind === 'discard-file' && <p>Discard removes unsaved edits to this file.</p>}
      {!action && <p>Save or discard your unsaved changes before closing.</p>}
      {error && (
        <p className="dialog-error" role="alert">
          {error}
        </p>
      )}
    </Dialog>
  );
}
