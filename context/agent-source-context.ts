export const sourceError = 'Source edits are invalid. Review them in Source.';

/** Source may contain native model files or invalid private text; observe metadata only. */
export function agentSource(draft: string | null, error: string) {
  return {
    pending: draft !== null,
    draft: null,
    error: error ? sourceError : '',
    draftCharacters: draft?.length ?? 0,
  };
}
