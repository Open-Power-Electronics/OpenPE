import { X } from 'lucide-react';

export default function EditorAnalysisHeader({
  title,
  onClose,
  closeDisabled,
}: {
  title: string;
  onClose: () => void;
  closeDisabled?: boolean;
}) {
  return (
    <header className="editor-dock-header editor-plugin-header">
      <h2>{title}</h2>
      <button
        type="button"
        className="tool-button"
        aria-label={`Close ${title}`}
        title="Close"
        disabled={closeDisabled}
        onClick={onClose}
      >
        <X size={17} aria-hidden="true" />
      </button>
    </header>
  );
}
