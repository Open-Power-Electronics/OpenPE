'use client';

import { useEffect, useRef, useState } from 'react';
import { CheckCircle2, ExternalLink, Search } from 'lucide-react';
import Dialog from '@/components/Dialog';
import { SpiceModelIcon } from '@/components/EditorIcons';
import FooterAction from '@/components/FooterAction';
import Select from '@/components/Select';
import { api, type SpiceModelCatalog } from '@/lib/bridge';
import sources from '../resources/model-sources.json';

type ModelPackage = {
  archive: string;
  filename?: string;
  title: string;
  encryption: 'encrypted' | 'unencrypted' | 'unknown';
  modelId?: string;
  website?: boolean;
};
type SearchResult = { partNumber: string; models: ModelPackage[] };
type Task = 'search' | 'refresh' | 'download' | 'website' | 'import';

function packageName(source: string, model: ModelPackage, models: ModelPackage[]) {
  const title = model.title.trim();
  if (model.filename && (source === 'onsemi' || source === 'toshiba')) return model.filename;
  if (title && !models.some((other) => other !== model && other.title.trim() === title))
    return title;
  return model.filename ?? `${model.archive}.ZIP`;
}

function reviewedArchive(models: ModelPackage[]) {
  return (
    models.find(({ encryption, modelId }) => encryption === 'unencrypted' && modelId)?.archive ?? ''
  );
}

export default function SpiceModelDownloads({
  initialSearch,
  fileId,
  onClose,
}: {
  initialSearch: string;
  fileId?: string;
  onClose: () => void;
}) {
  const [query, setQuery] = useState(
    /^[a-z0-9][a-z0-9_.-]{1,39}$/i.test(initialSearch.trim()) ? initialSearch.trim() : '',
  );
  const [source, setSource] = useState(sources[0]);
  const [selected, setSelected] = useState('');
  const [result, setResult] = useState<SearchResult | null>(null);
  const [added, setAdded] = useState(false);
  const [busy, setBusy] = useState<Task | null>(null);
  const [error, setError] = useState('');
  const [opened, setOpened] = useState(false);
  const request = useRef<AbortController | null>(null);
  const composing = useRef(false);
  const input = useRef<HTMLInputElement>(null);
  const partNumber = query.trim().toUpperCase();
  const series = source.value === 'wurth' || source.value === 'coilcraft';
  const canSearch = !busy && (!!partNumber || series);
  const choice = result?.models.find(
    ({ archive, encryption }) => archive === selected && encryption !== 'encrypted',
  );
  useEffect(() => () => request.current?.abort(), []);

  function close() {
    if (composing.current) return;
    request.current?.abort();
    onClose();
  }

  function clearResults() {
    setResult(null);
    setSelected('');
    setAdded(false);
    setError('');
    setOpened(false);
  }

  function changeSource(value: string) {
    const next = sources.find((option) => option.value === value);
    if (!next || next === source || request.current || composing.current) return;
    setSource(next);
    clearResults();
    input.current?.focus();
    input.current?.select();
  }

  async function run(action: Task, prepare: (id: string, signal: AbortSignal) => Promise<void>) {
    if (request.current || composing.current) return;
    if (!fileId || !window.openpe) {
      setError('Use the desktop app to download SPICE models.');
      return;
    }
    const control = new AbortController();
    request.current = control;
    setBusy(action);
    setError('');
    setOpened(false);
    try {
      await prepare(fileId, control.signal);
    } catch (reason) {
      if (!control.signal.aborted)
        setError(reason instanceof Error ? reason.message : 'The SPICE model request failed.');
    } finally {
      request.current = null;
      if (!control.signal.aborted) setBusy(null);
    }
  }

  function search(action: 'search' | 'refresh' = 'search') {
    if (!canSearch) return;
    const previous = action === 'refresh' ? choice : undefined;
    void run(action, async (fileId, signal) => {
      clearResults();
      const result: SearchResult = await (
        await api(`simulation/${source.value}-model-search`, {
          method: 'POST',
          body: JSON.stringify({ fileId, partNumber }),
          signal,
        })
      ).json();
      signal.throwIfAborted();
      if (result?.partNumber !== partNumber || !Array.isArray(result.models))
        throw new Error('Invalid SPICE model search result.');
      setResult(result);
      // Non-TI archive keys are issued anew on each search.
      const matches = previous
        ? result.models.filter((model) =>
            source.value === 'ti'
              ? model.archive === previous.archive
              : model.filename === previous.filename &&
                model.title === previous.title &&
                model.website === previous.website,
          )
        : [];
      setSelected(
        matches.length === 1 && matches[0].encryption !== 'encrypted'
          ? matches[0].archive
          : reviewedArchive(result.models),
      );
    });
  }

  function showWebsite(archive?: string) {
    void run('website', async (fileId, signal) => {
      await window.openpe!.openSpiceModelPage(fileId, {
        source: source.value,
        partNumber,
        ...(archive && { archive }),
      });
      signal.throwIfAborted();
      setOpened(true);
    });
  }

  function addedToLibrary(packet: { libraries: SpiceModelCatalog[] }) {
    if (
      !Array.isArray(packet?.libraries) ||
      !packet.libraries.length ||
      packet.libraries.some(
        (library) =>
          typeof library?.path !== 'string' ||
          !Array.isArray(library.models) ||
          !Array.isArray(library.issues),
      )
    )
      throw new Error('Invalid SPICE library inspection.');
    setAdded(true);
  }

  function importFile() {
    void run('import', async (fileId, signal) => {
      const packet = await window.openpe!.importSpiceModel(fileId);
      signal.throwIfAborted();
      if (packet === null) return;
      clearResults();
      addedToLibrary(packet);
    });
  }

  function download() {
    if (!choice || !result) return;
    if (choice.website) return showWebsite(choice.archive);
    void run('download', async (fileId, signal) => {
      try {
        const response = await api(`simulation/${source.value}-model`, {
          method: 'POST',
          body: JSON.stringify({ fileId, archive: choice.archive }),
          signal,
        });
        const packet = await response.json();
        signal.throwIfAborted();
        addedToLibrary(packet);
      } catch (error) {
        const code = (error as { code?: string })?.code;
        if (
          !signal.aborted &&
          (code === 'OPENPE_TI_MODEL_ENCRYPTED' || code === 'OPENPE_SPICE_MODEL_ENCRYPTED')
        ) {
          const models = result.models.map((model): ModelPackage =>
            model.archive === choice.archive ? { ...model, encryption: 'encrypted' } : model,
          );
          setResult({ ...result, models });
          setSelected(reviewedArchive(models));
        }
        throw error;
      }
    });
  }

  return (
    <Dialog
      title="Download SPICE models"
      icon={<SpiceModelIcon size={20} aria-hidden />}
      className="spice-library-dialog"
      onClose={close}
      busy={busy === 'import'}
      footer={
        <>
          <FooterAction label="Import" variant="secondary" disabled={!!busy} onClick={importFile} />
          <FooterAction
            label="Refresh"
            variant="secondary"
            busy={busy === 'refresh'}
            busyLabel="Refresh…"
            disabled={!canSearch}
            onClick={() => search('refresh')}
          />
          {added ? (
            <FooterAction label="Done" onClick={close} disabled={!!busy} />
          ) : (
            <FooterAction
              label={choice?.website ? 'Review' : 'Download'}
              busyLabel="Download…"
              title={choice?.website ? 'Review the model on the manufacturer website' : undefined}
              busy={busy === 'download'}
              disabled={!!busy || !choice}
              onClick={download}
            />
          )}
        </>
      }
    >
      <div
        className="spice-downloads"
        onCompositionStart={() => (composing.current = true)}
        onCompositionEnd={() => (composing.current = false)}
        onKeyDownCapture={(event) => {
          if (
            (composing.current ||
              event.nativeEvent.isComposing ||
              event.nativeEvent.keyCode === 229) &&
            ['Enter', 'Escape', ' '].includes(event.key)
          ) {
            event.preventDefault();
            event.stopPropagation();
          }
        }}
      >
        <div className="spice-manufacturers" role="group" aria-label="Manufacturers">
          {sources.map((item) => (
            <button
              type="button"
              key={item.value}
              disabled={!!busy}
              aria-pressed={item === source}
              onClick={() => changeSource(item.value)}
            >
              {item.label}
            </button>
          ))}
        </div>
        <div className="spice-model-browser">
          <div className="spice-manufacturer-heading">
            <strong>{source.label}</strong>
            <Select
              label="Model source"
              value={source.value}
              options={sources}
              onBeforeOpen={() => !composing.current}
              onChange={changeSource}
              disabled={!!busy}
              popupMatchWidth="trigger"
            />
            <button
              className="dialog-button quiet"
              type="button"
              disabled={!!busy}
              onClick={() => showWebsite()}
              title="Open the official manufacturer page in your browser"
            >
              Website <ExternalLink size={14} aria-hidden />
            </button>
          </div>
          <form
            className="spice-model-browser-search-row"
            onSubmit={(event) => {
              event.preventDefault();
              search();
            }}
          >
            <label className="spice-model-browser-search">
              <Search size={17} aria-hidden />
              <input
                data-autofocus
                ref={input}
                type="search"
                aria-label="Search SPICE models"
                placeholder={`${series ? 'Series' : 'Part no.'} · ${source.example}`}
                maxLength={40}
                disabled={!!busy}
                value={query}
                onChange={(event) => {
                  setQuery(event.target.value);
                  clearResults();
                }}
              />
            </label>
            <button
              className="dialog-button secondary"
              type="submit"
              title={
                series && !partNumber ? 'List available series libraries' : 'Search SPICE models'
              }
              disabled={!canSearch}
            >
              {busy === 'search' ? 'Searching…' : series && !partNumber ? 'List' : 'Search'}
            </button>
          </form>
          {error && (
            <p className="dialog-error" role="alert">
              {error}
            </p>
          )}
          {result && (
            <fieldset className="spice-model-browser-catalog" disabled={!!busy}>
              <legend>Model packages</legend>
              <div className="spice-model-browser-results">
                {result.models.map((model) => (
                  <label
                    key={model.archive}
                    className="spice-model-browser-result"
                    data-unavailable={model.encryption === 'encrypted' || undefined}
                  >
                    <input
                      type="radio"
                      name="spice-model-package"
                      checked={selected === model.archive}
                      disabled={model.encryption === 'encrypted'}
                      onChange={() => {
                        setSelected(model.archive);
                        setAdded(false);
                        setError('');
                        setOpened(false);
                      }}
                    />
                    <strong>{packageName(source.value, model, result.models)}</strong>
                    {model.encryption === 'encrypted' && (
                      <span className="spice-model-status">Encrypted</span>
                    )}
                    {model.website && <span className="spice-model-status">Website</span>}
                  </label>
                ))}
                {!result.models.length && (
                  <div role="status">No SPICE packages found for {result.partNumber}.</div>
                )}
              </div>
            </fieldset>
          )}
          {added && (
            <section className="spice-model-summary" role="status">
              <strong>
                <CheckCircle2 size={16} aria-hidden /> Added to local library
              </strong>
            </section>
          )}
          {opened && !busy && <div role="status">Continue in your browser</div>}
        </div>
      </div>
    </Dialog>
  );
}
