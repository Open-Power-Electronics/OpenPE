import { Trash2 } from 'lucide-react';

/** One deletion affordance for all Properties docks. Domain owners retain their gates. */
export default function PropertyDeleteButton({
  disabled,
  onClick,
  text = false,
  label = 'Delete object',
}: {
  disabled?: boolean;
  onClick: () => void;
  text?: boolean;
  label?: string;
}) {
  return (
    <button
      type="button"
      className={`icon-button property-delete-action${text ? ' dialog-footer-text' : ''}`}
      aria-label={label}
      title={label}
      data-edit-action
      disabled={disabled}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) {
          event.preventDefault();
          event.stopPropagation();
        }
      }}
      onClick={onClick}
    >
      {text ? 'Delete' : <Trash2 size={16} aria-hidden />}
    </button>
  );
}
