import { RotateCw } from 'lucide-react';
import Select from './Select';

export type EditorEditAction = {
  id: string;
  label: string;
  disabled?: boolean;
  run: () => void;
};

export default function EditorEditMenu({
  label,
  actions,
  active = true,
  onError,
}: {
  label: string;
  actions: readonly EditorEditAction[];
  active?: boolean;
  onError?: (message: string) => void;
}) {
  return (
    <Select
      label={label}
      value=""
      icon={<RotateCw aria-hidden="true" />}
      compact
      iconOnly
      showChevron={false}
      active={active}
      disabled={!actions.some((action) => !action.disabled)}
      options={actions.map(({ id, label, disabled }) => ({ value: id, label, disabled }))}
      onChange={(id) => {
        try {
          actions.find((action) => action.id === id)?.run();
        } catch (error) {
          if (!onError) throw error;
          onError(error instanceof Error ? error.message : String(error));
        }
      }}
    />
  );
}
