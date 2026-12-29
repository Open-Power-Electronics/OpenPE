import type { ChatSession } from '@/lib/agent/chat-sessions';
import {
  maxAgentReferences,
  maxDraftLength,
  validReference,
  type DesignReference,
} from '@/lib/agent/references';

/** Prepare an ordinary editable draft. Sending and reference resolution stay in Chat. */
export function prepareSpiceModelRequest(session: ChatSession, target: DesignReference) {
  if (target.kind !== 'component' || !validReference(target))
    throw new Error('This component cannot be referenced in an Agent message.');
  const intro = 'Create a standalone SPICE library file (.lib) for ';
  const prompt =
    intro +
    '@' +
    target.label +
    '. Check the symbol pins and available specifications first. Ask me for missing data. ' +
    'Include a named .MODEL or .SUBCKT for this component. Suggest a filename, then return ' +
    'the complete file contents in one code block. Use SPICE comments for the pin mapping, ' +
    'assumptions and limits.';
  const references = session.references ?? [];
  const previous = references.at(-1);
  if (
    session.draft.endsWith(prompt) &&
    previous?.kind === target.kind &&
    previous.start === session.draft.length - prompt.length + intro.length &&
    previous.id === target.id &&
    previous.sheetId === target.sheetId &&
    previous.label === target.label
  )
    return session;
  const prefix = session.draft + (session.draft ? '\n\n' : '');
  const draft = prefix + prompt;
  if (draft.length > maxDraftLength || references.length >= maxAgentReferences)
    throw new Error(
      'Shorten the Agent draft or start a new conversation before adding a model request.',
    );
  return {
    ...session,
    draft,
    references: [...references, { ...target, start: prefix.length + intro.length }],
  };
}
