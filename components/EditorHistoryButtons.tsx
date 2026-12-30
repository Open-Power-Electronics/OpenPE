import { Redo2, Undo2 } from 'lucide-react';
import { guardButtonActivation } from './button-activation';

export default function EditorHistoryButtons({
  onUndo,
  onRedo,
}: {
  onUndo?: () => void;
  onRedo?: () => void;
}) {
  return (
    <>
      <button
        type="button"
        className="tool-button"
        title="Undo"
        aria-label="Undo"
        disabled={!onUndo}
        onKeyDown={guardButtonActivation}
        onKeyUp={guardButtonActivation}
        onClick={onUndo}
      >
        <Undo2 size={16} aria-hidden />
      </button>
      <button
        type="button"
        className="tool-button"
        title="Redo"
        aria-label="Redo"
        disabled={!onRedo}
        onKeyDown={guardButtonActivation}
        onKeyUp={guardButtonActivation}
        onClick={onRedo}
      >
        <Redo2 size={16} aria-hidden />
      </button>
    </>
  );
}
