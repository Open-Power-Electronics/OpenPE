import { api } from '@/lib/bridge';
import type { ReasoningEffort } from '@/lib/agent/chat-stream';
import {
  agentModelLimit,
  isProviderReasoningEffort,
  validAgentModelId,
  validDeepSeekReasoningEffort,
} from '@/lib/agent/providers';

// These Codex service entries are not user-facing chat models. Keep this
// exclusion exact so new models and similarly named vendor IDs still appear.
const codexServiceIds = new Set(['gpt-reserve', 'codex-auto-review']);

const modelFields = new Set([
  'id',
  'label',
  'description',
  'textInput',
  'efforts',
  'deepseekReasoning',
]);

type DeepSeekReasoning = {
  options: { value: string; label: string; description?: string }[];
  currentValue: string;
};

export type ModelOption = {
  id: string;
  label: string;
  description?: string;
  textInput?: false;
  efforts?: ReasoningEffort[];
  deepseekReasoning?: DeepSeekReasoning | null;
};

// Only add the exact ID when multiple choices have the same display name.
export function modelChoices(models: ModelOption[]) {
  const labels = new Map<string, number>();
  for (const { label } of models) labels.set(label, (labels.get(label) ?? 0) + 1);
  return models.map(({ id, label }) => ({
    value: id,
    label: labels.get(label) === 1 || label === id ? label : label + ' · ' + id,
  }));
}

type ModelCatalog = {
  models: ModelOption[];
  byId: Map<string, ModelOption>;
  defaultModel?: string | null;
};
export type CatalogSnapshot = {
  control: AbortController;
  reasoning: ReadonlyMap<string, ModelReasoningRequest>;
  catalog?: ModelCatalog;
  error?: string;
} | null;
type ModelReasoningRequest = {
  control: AbortController;
  model?: ModelOption;
  error?: string;
};

function validDeepSeekReasoning(reasoning: DeepSeekReasoning | null) {
  if (reasoning === null) return true;
  if (
    typeof reasoning !== 'object' ||
    Object.keys(reasoning).length !== 2 ||
    !validDeepSeekReasoningEffort(reasoning.currentValue) ||
    !Array.isArray(reasoning.options) ||
    !reasoning.options.length ||
    reasoning.options.length > 64 ||
    reasoning.options.some(
      (option) =>
        !option ||
        !validDeepSeekReasoningEffort(option.value) ||
        typeof option.label !== 'string' ||
        !option.label.trim() ||
        option.label.length > 100 ||
        (option.description !== undefined &&
          (typeof option.description !== 'string' || option.description.length > 300)) ||
        Object.keys(option).some((key) => !['value', 'label', 'description'].includes(key)),
    )
  )
    return false;
  const values = new Set(reasoning.options.map((option) => option.value));
  return values.size === reasoning.options.length && values.has(reasoning.currentValue);
}

function validModelOption(provider: string, item: ModelOption) {
  if (
    !item ||
    !validAgentModelId(provider, item.id) ||
    typeof item.label !== 'string' ||
    !item.label.trim() ||
    item.label.length > 512 ||
    (item.description !== undefined &&
      (typeof item.description !== 'string' || item.description.length > 512))
  )
    return false;
  if (
    item.textInput !== undefined &&
    (!['codex', 'pi'].includes(provider) || item.textInput !== false)
  )
    return false;
  if (
    item.efforts !== undefined &&
    (!Array.isArray(item.efforts) ||
      new Set(item.efforts).size !== item.efforts.length ||
      item.efforts.some((effort) => !isProviderReasoningEffort(provider, effort)))
  )
    return false;
  if (
    item.deepseekReasoning !== undefined &&
    (provider !== 'deepseek' || !validDeepSeekReasoning(item.deepseekReasoning))
  )
    return false;
  return Object.keys(item).every((key) => modelFields.has(key));
}

function parseCatalog(
  provider: string,
  result: {
    models: ModelOption[];
    defaultModel?: string | null;
    reasoningUnavailable?: string;
  },
  preferredModel?: string,
): ModelCatalog {
  const invalid = () => new Error('The Agent returned an invalid model catalog.');
  if (
    !Array.isArray(result?.models) ||
    result.models.length > agentModelLimit ||
    (result.defaultModel != null && !validAgentModelId(provider, result.defaultModel)) ||
    Object.keys(result).some(
      (key) => !['models', 'defaultModel', 'reasoningUnavailable'].includes(key),
    )
  )
    throw invalid();
  const byId = new Map<string, ModelOption>();
  for (const item of result.models) {
    if (!validModelOption(provider, item) || byId.has(item.id)) throw invalid();
    byId.set(item.id, item);
  }
  if (
    result.reasoningUnavailable !== undefined &&
    (result.reasoningUnavailable !== preferredModel || !byId.has(result.reasoningUnavailable))
  )
    throw invalid();
  // Validate the entire response before deriving the picker choices.
  // An excluded default or saved ID must not select another model implicitly.
  for (const [id, item] of byId)
    if (item.textInput === false || (provider === 'codex' && codexServiceIds.has(id)))
      byId.delete(id);
  return { models: [...byId.values()], byId, defaultModel: result.defaultModel };
}

async function requestModels(params: Record<string, string>, signal: AbortSignal) {
  const response = await api('models?' + new URLSearchParams(params), {
    signal,
    cache: 'no-store',
  });
  const result = await response.json();
  signal.throwIfAborted();
  const catalog = parseCatalog(params.provider, result, params.preferredModel);
  return { catalog, reasoningUnavailable: result.reasoningUnavailable as string | undefined };
}

// One immutable snapshot per provider in this window. A reset retires the
// snapshot and all its reads together. No project, turn or credential is stored.
function createCatalog(provider: string) {
  let current: CatalogSnapshot = null;
  const listeners = new Set<() => void>();
  const users = new WeakMap<ModelOption, number>();
  function publish(next: CatalogSnapshot) {
    current = next;
    for (const listener of listeners) listener();
  }
  function reset() {
    current?.control.abort();
    for (const request of current?.reasoning.values() ?? []) request.control.abort();
    publish(null);
  }
  function load(value = '') {
    if (current) return;
    const control = new AbortController();
    publish({ control, reasoning: new Map() });
    const preferred =
      (provider === 'deepseek' || provider === 'antigravity') && validAgentModelId(provider, value);
    void requestModels({ provider, ...(preferred && { preferredModel: value }) }, control.signal)
      .then(({ catalog, reasoningUnavailable }) => {
        if (control.signal.aborted) return;
        const reasoning = new Map<string, ModelReasoningRequest>();
        if (reasoningUnavailable)
          reasoning.set(reasoningUnavailable, {
            control,
            error: 'Could not load reasoning options.',
          });
        publish({ control, catalog, reasoning });
      })
      .catch((error) => {
        if (!control.signal.aborted)
          publish({
            control,
            reasoning: new Map(),
            error: error?.message || 'Model discovery failed.',
          });
      });
  }
  function setReasoning(id: string, result?: ModelReasoningRequest, catalog = current?.catalog) {
    if (!current) return;
    const reasoning = new Map(current.reasoning);
    if (result) reasoning.set(id, result);
    else reasoning.delete(id);
    publish({ ...current, reasoning, catalog });
  }
  function loadReasoning(model: string) {
    const control = new AbortController();
    setReasoning(model, { control });
    void requestModels({ provider, model }, control.signal)
      .then(({ catalog }) => {
        const item = catalog.byId.get(model);
        if (
          !item ||
          (provider === 'deepseek' ? item.deepseekReasoning : item.efforts) === undefined
        )
          throw new Error('The Agent returned invalid reasoning options.');
        if (
          control.signal.aborted ||
          current?.reasoning.get(model)?.control !== control ||
          !current.catalog
        )
          return;
        // A second composer can finish a different read first. Merge against
        // the live snapshot and retain the identities of watched choices.
        let updated = current.catalog;
        const additions = catalog.models.filter(({ id }) => !updated.byId.has(id));
        if (additions.length) {
          if (updated.models.length + additions.length > agentModelLimit)
            throw new Error('The Agent returned an oversized model catalog.');
          const byId = new Map(updated.byId);
          for (const option of additions) byId.set(option.id, option);
          updated = { ...updated, models: [...byId.values()], byId };
        }
        setReasoning(model, { control, model: item }, updated);
      })
      .catch((error) => {
        if (!control.signal.aborted)
          setReasoning(model, { control, error: error?.message || 'Reasoning discovery failed.' });
      });
  }
  function watchReasoning(item: ModelOption) {
    const id = item.id;
    if (current?.catalog?.byId.get(id) !== item) return;
    users.set(item, (users.get(item) ?? 0) + 1);
    if (!current.reasoning.has(id)) loadReasoning(id);
    return () => {
      const remaining = (users.get(item) ?? 1) - 1;
      if (remaining) {
        users.set(item, remaining);
        return;
      }
      users.delete(item);
      // A sibling composer or React effect replay may take over this read.
      queueMicrotask(() => {
        if (users.has(item) || current?.catalog?.byId.get(id) !== item) return;
        const request = current.reasoning.get(id);
        if (!request || request.model || request.error) return;
        request.control.abort();
        setReasoning(id);
      });
    };
  }
  function selection(value: string, observedModel = '', snapshot = current) {
    const catalog = snapshot?.catalog;
    const currentModel = value || catalog?.defaultModel || observedModel;
    const selected = catalog?.byId.get(currentModel);
    const needsReasoning =
      selected &&
      ((provider === 'deepseek' && selected.deepseekReasoning === undefined) ||
        (provider === 'antigravity' && selected.efforts === undefined));
    const reasoning = needsReasoning ? snapshot?.reasoning.get(currentModel) : undefined;
    return {
      models: catalog?.models ?? [],
      currentModel,
      selected: reasoning?.model ?? selected,
      reasoningTarget: needsReasoning ? selected : undefined,
      reasoningLoading: Boolean(needsReasoning && !reasoning?.model && !reasoning?.error),
      reasoningError: reasoning?.error,
      retryCatalog() {
        if (!snapshot || current !== snapshot || (!snapshot.error && !catalog)) return;
        reset();
        load(value);
      },
      retryReasoning() {
        if (!reasoning?.error || current?.reasoning.get(currentModel) !== reasoning) return;
        loadReasoning(currentModel);
      },
      error: snapshot?.error,
    };
  }
  return {
    load,
    reset,
    selection,
    watchReasoning,
    snapshot: () => current,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

const catalogs = new Map<string, ReturnType<typeof createCatalog>>();
export function agentModelCatalog(provider: string) {
  let catalog = catalogs.get(provider);
  if (!catalog) {
    catalog = createCatalog(provider);
    catalogs.set(provider, catalog);
  }
  return catalog;
}

export function resetAgentModelCatalogs() {
  for (const catalog of catalogs.values()) catalog.reset();
}
