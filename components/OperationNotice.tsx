'use client';

import { AlertCircle, X } from 'lucide-react';
import {
  createContext,
  useContext,
  useLayoutEffect,
  useState,
  type Dispatch,
  type SetStateAction,
  type RefObject,
} from 'react';
import { guardButtonActivation } from './button-activation';

type Notice = { message: string; render?: boolean };

// Keep the actionable host error without the internal Electron channel.
export function operationMessage(message: string) {
  return message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '');
}

/** A dismissible operation error never owns or resets the failed draft. */
export function OperationNotice({
  message,
  render,
  onDismiss,
  composing,
}: Notice & {
  onDismiss: () => void;
  composing?: RefObject<boolean>;
}) {
  return (
    <div
      className="workbench-operation-notice"
      data-agent-private
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => event.stopPropagation()}
    >
      <AlertCircle size={16} aria-hidden />
      <span key={message} role="alert" tabIndex={0} data-model-render-status={render || undefined}>
        {operationMessage(message)}
      </span>
      <button
        type="button"
        className="tool-button"
        title="Dismiss message"
        aria-label="Dismiss message"
        onKeyDown={(event) => {
          guardButtonActivation(event);
          if (composing?.current) event.preventDefault();
        }}
        onKeyUp={guardButtonActivation}
        onPointerDown={(event) => {
          if (composing?.current) event.preventDefault();
        }}
        onClick={() => {
          if (!composing?.current) onDismiss();
        }}
      >
        <X size={14} aria-hidden />
      </button>
    </div>
  );
}

// Tool sheets and the inspector can mount in different portals. Report to the
// owning drawing only, including when another project keeps a hidden editor.
export const OperationErrors = createContext<Dispatch<SetStateAction<Notice[]>> | null>(null);

export function useOperationErrors() {
  const [errors, publish] = useState<Notice[]>([]);
  const latest = errors.at(-1);
  const notice = latest && (
    <OperationNotice
      {...latest}
      onDismiss={() => publish((current) => current.filter((e) => e.message !== latest.message))}
    />
  );
  return { publish, notice };
}

function conciseCadError(message: string) {
  const detail = message.trim().replace(/^Model CAD:\s*/i, '');
  if (/^Geometry preparation failed\./i.test(detail)) {
    if (/selected edge is missing or ambiguous/i.test(detail))
      return 'The edge changed. Select it again on the current solid.';
    if (/fillet|chamfer/i.test(detail))
      return 'Could not finish these edges. Try a smaller size or a different selection.';
    if (/no solid|empty solid/i.test(detail))
      return 'The operation leaves no solid. Check the dimensions and overlap.';
    return 'Could not build the solid. Check the dimensions and selected geometry.';
  }
  return detail || message;
}

export function CadError({ message, render }: Notice) {
  const publish = useContext(OperationErrors);
  const text = conciseCadError(message);
  useLayoutEffect(() => {
    if (!publish || !text) return;
    const entry = { message: text, render };
    publish((previous) => [...previous, entry]);
    return () => publish((previous) => previous.filter((item) => item !== entry));
  }, [text, render, publish]);
  // The standalone library editor owns its own dialog and error surface.
  return publish || !text ? null : <p role="alert">{text}</p>;
}
