'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { Search } from 'lucide-react';
import Dialog from '@/components/Dialog';
import { SpiceModelIcon } from '@/components/EditorIcons';
import FooterAction from '@/components/FooterAction';
import Select from '@/components/Select';
import type { SpiceModelCatalog, SpiceModelDeclaration } from '@/lib/bridge';
import sources from '../resources/model-sources.json';
import reviewedLibraries from '../resources/reviewed-libraries.json';

function fileOptions(files: string[]) {
  const counts = new Map<string, number>();
  const entries = files.map((value) => {
    const segments = value.split('/');
    const source =
      segments.length === 4
        ? segments[1]
        : (reviewedLibraries.find((entry) => entry.file === value)?.source ?? 'ti');
    const vendor = sources.find((item) => item.value === source)?.label ?? 'Imported file';
    const label = `${segments.at(-1)} · ${vendor}`;
    counts.set(label, (counts.get(label) ?? 0) + 1);
    return { value, label, version: segments.length === 4 ? segments[2] : '' };
  });
  return entries.map(({ value, label, version }) => ({
    value,
    label: counts.get(label) === 1 || !version ? label : `${label} · ${version.slice(0, 8)}`,
  }));
}

const pageSize = 100;
const changed = 'The project changed. Choose the local model again.';

export default function SpiceModelChooser({
  component,
  fileId,
  getRevision,
  modelIssue,
  onClose,
  onBrowse,
  onChoose,
}: {
  component: string;
  fileId?: string;
  getRevision?: () => number;
  modelIssue: (declaration: SpiceModelDeclaration, path: string) => string;
  onClose: () => void;
  onBrowse: () => void;
  onChoose: (
    catalog: SpiceModelCatalog,
    declaration: SpiceModelDeclaration,
    revision?: number,
  ) => void;
}) {
  const [files, setFiles] = useState<string[]>([]);
  const [library, setLibrary] = useState<{ catalog: SpiceModelCatalog; revision?: number } | null>(
    null,
  );
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState('');
  const [limit, setLimit] = useState(pageSize);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const request = useRef(0);
  const composing = useRef(false);

  useEffect(() => {
    const id = ++request.current;
    async function list() {
      try {
        if (!fileId || !window.openpe)
          throw new Error('Use the desktop app to choose a model file.');
        const paths = await window.openpe.listSpiceModels(fileId);
        if (request.current === id) setFiles(paths);
      } catch (reason) {
        if (request.current === id)
          setError(reason instanceof Error ? reason.message : 'Could not load the local library.');
      } finally {
        if (request.current === id) setBusy(false);
      }
    }
    void list();
    return () => {
      request.current++;
    };
  }, [fileId]);

  async function inspect(path: string) {
    if (!fileId || !window.openpe || busy || composing.current) return;
    const id = ++request.current;
    const revision = getRevision?.();
    setBusy(true);
    setError('');
    setSelected('');
    setQuery('');
    setLimit(pageSize);
    setLibrary(null);
    try {
      const catalog = await window.openpe.inspectSpiceModel(fileId, path);
      if (request.current !== id) return;
      if (getRevision?.() !== revision) throw new Error(changed);
      if (
        !catalog ||
        catalog.path !== path ||
        !Array.isArray(catalog.models) ||
        !Array.isArray(catalog.issues)
      )
        throw new Error('The local SPICE library is unavailable. Choose the file again.');
      setLibrary({ catalog, revision });
    } catch (reason) {
      if (request.current === id)
        setError(reason instanceof Error ? reason.message : 'Could not inspect the local library.');
    } finally {
      if (request.current === id) setBusy(false);
    }
  }

  const options = useMemo(() => fileOptions(files), [files]);
  const models = useMemo(
    () =>
      library?.catalog.models.map((declaration) => ({
        declaration,
        issue: modelIssue(declaration, library.catalog.path),
      })) ?? [],
    [library, modelIssue],
  );
  const compatible = models.filter((model) => !model.issue);
  const visible = models.filter(({ declaration }) =>
    declaration.name.toLowerCase().includes(query.trim().toLowerCase()),
  );
  const displayed = visible.slice(0, limit);
  const model = displayed.find(
    ({ declaration, issue }) =>
      !issue && (selected ? declaration.name === selected : compatible.length === 1),
  );

  function choose() {
    if (!model || !library || busy || composing.current) return;
    if (getRevision?.() !== library.revision) {
      setLibrary(null);
      setError(changed);
      return;
    }
    try {
      onChoose(library.catalog, model.declaration, library.revision);
      onClose();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'The model could not be applied.');
    }
  }

  return (
    <Dialog
      title="Choose local SPICE model"
      icon={<SpiceModelIcon size={20} aria-hidden />}
      className="spice-library-dialog"
      onClose={() => {
        if (!composing.current) onClose();
      }}
      footer={
        <>
          <FooterAction
            label="Browse"
            variant="secondary"
            onClick={() => {
              if (!composing.current) onBrowse();
            }}
          />
          <FooterAction label="Apply" disabled={busy || !model} onClick={choose} />
        </>
      }
    >
      <div
        className="spice-model-browser"
        onCompositionStart={() => (composing.current = true)}
        onCompositionEnd={() => (composing.current = false)}
        aria-busy={busy}
      >
        <strong>{component}</strong>
        <Select
          label="Local model library"
          options={options}
          value={library?.catalog.path ?? ''}
          disabled={busy || !files.length}
          placeholder={
            busy
              ? 'Loading local library…'
              : files.length
                ? 'Choose a local library'
                : 'Local model library'
          }
          onBeforeOpen={() => !composing.current}
          onChange={(path) => void inspect(path)}
          popupMatchWidth="trigger"
          popupMaxHeight={280}
        />
        {error && (
          <p className="dialog-error" role="alert">
            {error}
          </p>
        )}
        {!busy && !error && !files.length && <div role="status">Your local library is empty</div>}
        {library && (
          <>
            <label className="spice-model-browser-search">
              <Search size={17} aria-hidden />
              <input
                type="search"
                aria-label="Filter model names"
                placeholder="Filter model names"
                value={query}
                onChange={(event) => {
                  setQuery(event.target.value);
                  setLimit(pageSize);
                }}
              />
            </label>
            <fieldset className="spice-model-browser-catalog">
              <legend>Models</legend>
              <div className="spice-model-browser-results">
                {!compatible.length && (
                  <div role="status">No model in this library matches the component.</div>
                )}
                {models.length > 0 && !visible.length && (
                  <div role="status">No matching model names.</div>
                )}
                {displayed.map(({ declaration, issue }) => (
                  <label
                    key={declaration.name}
                    className="spice-model-browser-result"
                    title={issue || undefined}
                    data-unavailable={!!issue || undefined}
                  >
                    <input
                      type="radio"
                      name="spice-declaration"
                      checked={model?.declaration === declaration}
                      disabled={!!issue}
                      onChange={() => {
                        setSelected(declaration.name);
                        setError('');
                      }}
                    />
                    <strong>{declaration.name}</strong>
                    <span className="spice-model-pins">
                      {declaration.device ?? '.SUBCKT'} · {declaration.pins.join(' ')}
                    </span>
                    {issue && <span className="spice-model-status">Incompatible</span>}
                  </label>
                ))}
                {visible.length > limit && (
                  <button
                    className="dialog-button secondary"
                    type="button"
                    title="Show more models"
                    onClick={() => {
                      if (!composing.current) setLimit((value) => value + pageSize);
                    }}
                  >
                    More
                  </button>
                )}
              </div>
            </fieldset>
          </>
        )}
      </div>
    </Dialog>
  );
}
