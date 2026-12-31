import { FileText, RotateCcw, Save } from 'lucide-react';
import type { CloseChoice } from '@/lib/workspace-close';
import Dialog, { DialogSummary } from './Dialog';
import FooterAction from './FooterAction';

export type ConfirmationKind =
  | 'close'
  | 'close-project'
  | 'discard-source'
  | 'discard-file'
  | 'rewind-review'
  | 'revert-project';

// Conversations of a project without a saved location have nowhere to stay.
export type CloseLoss = 'changes' | 'conversations' | 'both';
const closeReviews = {
  changes: { title: 'Save changes', summary: 'Save or discard before closing.' },
  conversations: { title: 'Save project', summary: 'Discard deletes its conversations.' },
  both: { title: 'Save changes', summary: 'Discard also deletes its conversations.' },
} as const;
const draftActions = {
  'discard-source': {
    title: 'Discard Source changes?',
    label: 'Discard',
    Icon: RotateCcw,
    summary: 'Discard edits in all Source files.',
  },
  'discard-file': {
    title: 'Discard file changes?',
    label: 'Discard',
    Icon: RotateCcw,
    summary: 'Discard unsaved edits to this file.',
  },
  'revert-project': {
    title: 'Revert project changes?',
    label: 'Revert',
    Icon: RotateCcw,
    summary: 'Restore last save and discard drafts.',
  },
  'rewind-review': {
    title: 'Restore this point?',
    label: 'Restore',
    Icon: RotateCcw,
    summary: 'Discard all later edits permanently?',
  },
} as const;

export default function ConfirmationDialog({
  kind,
  laterEdits,
  loss = 'changes',
  documentTitle,
  pendingAction,
  error,
  onCancel,
  onConfirm,
}: {
  kind: ConfirmationKind;
  laterEdits?: number;
  loss?: CloseLoss;
  documentTitle?: string;
  pendingAction: CloseChoice | null;
  error: string;
  onCancel: () => void;
  onConfirm: (saveFirst?: boolean) => Promise<void>;
}) {
  const action = kind === 'close' || kind === 'close-project' ? null : draftActions[kind];
  const { title, summary } = action ?? closeReviews[loss];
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
        busyLabel={kind === 'revert-project' ? 'Reverting…' : action ? 'Discarding…' : 'Saving…'}
        disabled={busy}
        onClick={() => void onConfirm(action ? undefined : true)}
      />
    </>
  );
  return (
    <Dialog
      compact
      title={title}
      icon={<Icon size={20} />}
      busy={busy}
      onClose={onCancel}
      footer={footerActions}
    >
      <div className="dialog-document">
        <FileText size={20} aria-hidden="true" />
        <span>
          <strong>{documentTitle}</strong>
        </span>
      </div>
      {laterEdits ? (
        <DialogSummary details="This affects the whole project, including applied Source edits. Saved files and Git commits stay unchanged.">
          {`Discard ${laterEdits} later ${laterEdits === 1 ? 'edit' : 'edits'} permanently?`}
        </DialogSummary>
      ) : (
        <DialogSummary>{summary}</DialogSummary>
      )}
      {error && (
        <p className="dialog-error" role="alert">
          {error}
        </p>
      )}
    </Dialog>
  );
}
