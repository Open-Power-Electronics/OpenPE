'use client';
import { useId } from 'react';
import { ListChecks } from 'lucide-react';
import useRetiringConversationControl from './useRetiringConversationControl';

export default function AgentAttentionNavigation({
  count,
  active,
  onNavigate,
  onFocusInput,
}: {
  count: number;
  active: boolean;
  onNavigate: () => void;
  onFocusInput: () => void;
}) {
  const description = useId();
  const retainButton = useRetiringConversationControl(active, onFocusInput);
  if (!active || !count) return null;
  return (
    <div className="agent-attention-navigation" role="group" aria-label="Pending action reviews">
      <ListChecks size={16} aria-hidden="true" />
      <span id={description}>
        {count} {count === 1 ? 'action needs review' : 'actions need review'}
      </span>
      <button
        ref={retainButton}
        type="button"
        aria-label="Review pending actions"
        aria-describedby={description}
        onClick={onNavigate}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing || event.keyCode === 229) event.preventDefault();
        }}
      >
        Review
      </button>
    </div>
  );
}
