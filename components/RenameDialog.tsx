'use client';
import { useRef, useState } from 'react';
import { Pencil } from 'lucide-react';
import { displayName, MAX_DISPLAY_NAME_LENGTH } from '@/lib/display-name';
import Dialog from './Dialog';
import FooterAction from './FooterAction';
import { guardButtonActivation } from './button-activation';

export default function RenameDialog({
  kind,
  initialName,
  fileAction,
  defaultRenameFiles,
  onRename,
  onClose,
}: {
  kind: 'project' | 'conversation';
  initialName: string;
  fileAction?: 'rename' | 'copy';
  defaultRenameFiles: boolean;
  onRename: (name: string, renameFiles: boolean) => Promise<void>;
  onClose: () => void;
}) {
  const [name, setName] = useState(initialName);
  const [error, setError] = useState('');
  const [renameFiles, setRenameFiles] = useState(fileAction === 'rename' && defaultRenameFiles);
  const [busy, setBusy] = useState(false);
  const composing = useRef(false);
  async function submit() {
    if (busy || composing.current) return;
    try {
      setBusy(true);
      setError('');
      await onRename(displayName(name), !!fileAction && renameFiles);
    } catch (error) {
      setError((error as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog
      compact
      busy={busy}
      title={`Rename ${kind}`}
      icon={<Pencil size={20} />}
      onClose={onClose}
      footer={
        <>
          <FooterAction label="Cancel" disabled={busy} variant="secondary" onClick={onClose} />
          <FooterAction label="Rename" disabled={busy || !name.trim()} onClick={submit} />
        </>
      }
    >
      <label className="rename-input">
        Name
        <input
          data-autofocus
          readOnly={busy}
          value={name}
          maxLength={MAX_DISPLAY_NAME_LENGTH}
          onFocus={(event) => event.currentTarget.select()}
          onChange={(event) => {
            setName(event.target.value);
            setError('');
          }}
          onCompositionStart={() => {
            composing.current = true;
          }}
          onCompositionEnd={() => {
            composing.current = false;
          }}
          onKeyDown={(event) => {
            if (composing.current || event.nativeEvent.isComposing || event.keyCode === 229) {
              if (event.key === 'Enter' || event.key === 'Escape') event.preventDefault();
              return;
            }
            if (event.key === 'Enter' && !event.repeat) {
              event.preventDefault();
              submit();
            }
          }}
        />
      </label>
      {fileAction && (
        <label className="rename-files">
          <input
            type="checkbox"
            checked={renameFiles}
            disabled={busy}
            onChange={(event) => setRenameFiles(event.target.checked)}
            onKeyDown={guardButtonActivation}
            onKeyUp={guardButtonActivation}
          />
          {fileAction === 'copy' ? 'Save a personal copy' : 'Save and rename KiCad files'}
        </label>
      )}
      {fileAction === 'rename' && renameFiles && (
        <p className="rename-files-note">
          This saves all changes. Git history stays with the old path. Undo won’t rename files on disk.
        </p>
      )}
      {error && (
        <p className="dialog-error" role="alert">
          {error}
        </p>
      )}
    </Dialog>
  );
}
