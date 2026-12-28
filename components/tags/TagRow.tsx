import { isSystemTag } from '@/lib/component-tags';
import { useRef, useState, type ReactNode, type RefObject } from 'react';
import { Trash2 } from 'lucide-react';
import CanvasContextMenu from '../CanvasContextMenu';
import { useTagEditor, type VisualizationEditing } from './TagColorEditor';

/** Project-wide deletion is distinct from unchecking a single component. */
export default function TagRow({
  tag,
  editing: setup,
  composing,
  className,
  pressed,
  children,
}: {
  tag: { id: string; name: string };
  editing?: VisualizationEditing;
  composing?: RefObject<boolean>;
  className: string;
  pressed?: boolean;
  children: ReactNode;
}) {
  const row = useRef<HTMLDivElement>(null);
  const [error, setError] = useState('');
  const editor = useTagEditor();
  const editing = setup ?? editor?.editing;
  return (
    <>
      <div ref={row} tabIndex={-1} className={className} data-active={pressed}>
        {children}
      </div>
      {editing && !isSystemTag(tag.id) && (
        <CanvasContextMenu
          target={row}
          label={'Tag actions for ' + tag.name}
          active={!editing.disabled && !editor?.draft}
          identity={editing.revision}
          onOpen={() => setError('')}
          onError={setError}
          actions={[
            {
              id: 'delete-tag',
              group: 'remove',
              icon: Trash2,
              label: 'Delete tag',
              description: 'Remove “' + tag.name + '” from the entire project.',
              destructive: true,
              run: async () => {
                if (composing?.current) return;
                await editing.host.execute(
                  'project.tags.delete',
                  { tagId: tag.id },
                  { expectedRevision: String(editing.revision) },
                );
              },
            },
          ]}
        />
      )}
      {error && (
        <p className="dialog-error" role="alert">
          {error}
        </p>
      )}
    </>
  );
}
