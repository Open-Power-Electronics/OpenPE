'use client';

import {
  useRef,
  useState,
  type KeyboardEvent,
  type RefObject,
} from 'react';
import { Check, ChevronRight, Plus, SlidersHorizontal } from 'lucide-react';
import {
  maxSheetPins,
  schematicSheetBlocks,
  sheetPinShapes,
  type SheetBlock,
  type SheetPage,
  type SheetPinShape,
} from '@/lib/schematic/hierarchy';
import type { SchematicSheetUpdate } from '@/lib/kicad/project';
import type { DesignReference } from '@/lib/agent/references';
import { projectSaveShortcut } from '@/lib/command-modifier';
import { SheetIcon } from '../EditorIcons';
import { PropertyTab, PropertyTabs } from '../PropertyTabs';
import PropertyDeleteButton from '../PropertyDeleteButton';
import Select from '../Select';

export type SheetDetails = Pick<SchematicSheetUpdate, 'name' | 'pins'>;
export type SheetPropertiesDraft = { basis: string; name: string; shape?: SheetPinShape };
type SheetPropertyTarget = { id: string; name: string; shape?: SheetPinShape };

const propertyBasis = ({ name, shape }: SheetPropertyTarget) => JSON.stringify([name, shape]);

const shapeOptions = [
  { value: 'input', label: 'Input' },
  { value: 'output', label: 'Output' },
  { value: 'bidirectional', label: 'Bidirectional' },
  { value: 'tri_state', label: 'Tri-state' },
  { value: 'passive', label: 'Passive' },
] satisfies { value: SheetPinShape; label: string }[];

export function SheetProperties({
  sheet,
  pinId,
  drafts,
  active,
  onApply,
  onDelete,
  onDeletePin,
  onAddPin,
  onRequestSave,
}: {
  sheet: SheetBlock;
  pinId?: string;
  drafts: Map<string, SheetPropertiesDraft>;
  active: boolean;
  onApply: (details: SheetDetails) => void;
  onDelete: () => void;
  onDeletePin: (id: string) => void;
  onAddPin: () => void;
  onRequestSave: (saveAs: boolean) => void;
}) {
  const acceptedPins = sheet.pins.map(({ id, name, shape }) => ({ id, name, shape }));
  const pin = acceptedPins.find(({ id }) => id === pinId);
  const nameLabel = pin ? 'Pin name' : 'Reference';
  const sheetName = { id: sheet.id, name: sheet.name };
  const targets = pin ? [pin] : [sheetName, ...acceptedPins];
  const [edits, setEdits] = useState(() => {
    const retained = new Map<string, SheetPropertiesDraft>();
    for (const { id } of targets) {
      const draft = drafts.get(id);
      if (draft) retained.set(id, draft);
    }
    return retained;
  });
  const [error, setError] = useState<string>();
  const composing = useRef(false);
  const pending = targets.flatMap((target) => {
    const draft = edits.get(target.id);
    return draft ? [{ target, draft }] : [];
  });
  const dirty = pending.length > 0;
  const pinEditsPending = pending.some(({ target }) => target.id !== sheet.id);

  function updateDrafts(updates: [id: string, draft: SheetPropertiesDraft | undefined][]) {
    const next = new Map(edits);
    for (const [id, draft] of updates) {
      if (draft) {
        next.set(id, draft);
        drafts.set(id, draft);
      } else {
        next.delete(id);
        drafts.delete(id);
      }
    }
    setEdits(next);
  }

  function change(target: SheetPropertyTarget, name: string, shape?: SheetPinShape) {
    if (!active) return;
    setError(undefined);
    const draft =
      name === target.name && shape === target.shape
        ? undefined
        : { basis: edits.get(target.id)?.basis ?? propertyBasis(target), name, shape };
    updateDrafts([[target.id, draft]]);
  }

  function discard() {
    updateDrafts(pending.map(({ target }) => [target.id, undefined]));
    setError(undefined);
  }

  function apply() {
    if (!active || composing.current) return false;
    if (!dirty) return true;
    const stale = pending.filter(({ target, draft }) => draft.basis !== propertyBasis(target));
    if (stale.length) {
      updateDrafts(
        stale.map(({ target, draft }) => [target.id, { ...draft, basis: propertyBasis(target) }]),
      );
      setError('These properties changed. Review your edits and apply again.');
      return false;
    }
    const name = edits.get(sheet.id)?.name ?? sheet.name;
    const pins = acceptedPins.map((item) => {
      const edit = edits.get(item.id);
      if (!edit) return item;
      return {
        ...item,
        name: edit.name === item.name ? item.name : edit.name.trim(),
        shape: edit.shape ?? item.shape,
      };
    });
    try {
      if (!name.trim()) throw new Error('Enter a sheet name.');
      if (pins.some((item) => !item.name.trim())) throw new Error('Enter a pin name.');
      if (new Set(pins.map((item) => item.name)).size !== pins.length)
        throw new Error('Enter distinct names for the sheet pins.');
      onApply({ name, pins });
      discard();
      return true;
    } catch (failure) {
      setError((failure as Error).message);
      return false;
    }
  }

  const nameInput = (target: SheetPropertyTarget, label: string) => {
    const value = edits.get(target.id) ?? target;
    return (
      <input
        aria-label={label}
        value={value.name}
        disabled={!active}
        onChange={(event) => change(target, event.target.value, value.shape)}
        onBlur={target.id === sheet.id && !pinEditsPending ? apply : undefined}
        maxLength={128}
      />
    );
  };
  const pinType = (target: (typeof acceptedPins)[number], label: string) => (
    <Select
      label={label}
      value={edits.get(target.id)?.shape ?? target.shape}
      disabled={!active}
      options={shapeOptions}
      popupMatchWidth="content"
      onChange={(value) => {
        const next = sheetPinShapes.find((type) => type === value);
        if (next && !composing.current) {
          change(target, edits.get(target.id)?.name ?? target.name, next);
        }
      }}
    />
  );

  return (
    <form
      className="part-properties sheet-properties"
      data-pending-edit={dirty}
      onSubmit={(event) => {
        event.preventDefault();
        apply();
      }}
      onCompositionStart={() => {
        composing.current = true;
      }}
      onCompositionEnd={() => {
        composing.current = false;
      }}
      onKeyDownCapture={(event) => blockComposingKey(event, composing)}
      onKeyUpCapture={(event) => blockComposingKey(event, composing)}
      onKeyDown={(event) => {
        const shortcut = projectSaveShortcut(event);
        if (shortcut) {
          event.preventDefault();
          event.stopPropagation();
          if (!event.repeat && apply()) onRequestSave(shortcut === 'saveAs');
        } else if (event.key === 'Enter' && event.target instanceof HTMLInputElement) {
          event.preventDefault();
          if (!event.repeat) apply();
        } else if (event.key === 'Escape' && dirty && !event.defaultPrevented) {
          event.preventDefault();
          event.stopPropagation();
          discard();
        }
      }}
    >
      <div className="inspector-symbol">
        <div className="component-preview">
          <SheetIcon />
        </div>
        <div>
          <strong title={sheet.file}>{pin ? 'Sheet pin' : sheet.file}</strong>
          {pin && <span>{sheet.name}</span>}
        </div>
      </div>
      <PropertyTabs
        locked={!active}
        action={
          <>
            {(pin || dirty) && (
              <button
                type="submit"
                className="icon-button property-apply-action"
                aria-label="Apply"
                title="Apply"
                disabled={!active || !dirty}
              >
                <Check size={17} aria-hidden="true" />
              </button>
            )}
            {!pin && (
              <PropertyDeleteButton
                disabled={!active || dirty}
                onClick={() => {
                  if (!composing.current) onDelete();
                }}
              />
            )}
          </>
        }
      >
        <PropertyTab label="General" icon={SlidersHorizontal}>
          <div className="property-primary">
            <label className={pin ? undefined : 'sheet-name-field'}>
              {nameLabel}
              {nameInput(pin ?? sheetName, nameLabel)}
            </label>
            {pin && (
              <label>
                Pin type
                {pinType(pin, 'Pin type')}
              </label>
            )}
          </div>
          {!pin && (
            <>
              {acceptedPins.length ? (
                <>
                  <div className="property-primary sheet-pin-row sheet-pin-headings" aria-hidden="true">
                    <span>Pin name</span>
                    <span>Pin type</span>
                  </div>
                  {acceptedPins.map((item) => (
                    <div className="property-primary sheet-pin-row" key={item.id}>
                      {nameInput(item, `${item.name} pin name`)}
                      {pinType(item, `${item.name} pin type`)}
                      <PropertyDeleteButton
                        label={`Delete pin ${item.name}`}
                        disabled={!active || dirty}
                        onClick={() => {
                          if (!active || dirty || composing.current) return;
                          try {
                            onDeletePin(item.id);
                            setError(undefined);
                          } catch (failure) {
                            setError((failure as Error).message);
                          }
                        }}
                      />
                    </div>
                  ))}
                </>
              ) : (
                <p className="sheet-pin-empty">No pins.</p>
              )}
              <button
                type="button"
                className="property-add-field"
                disabled={!active || dirty || acceptedPins.length >= maxSheetPins}
                onClick={() => {
                  if (composing.current) return;
                  try {
                    setError(undefined);
                    onAddPin();
                  } catch (failure) {
                    setError((failure as Error).message);
                  }
                }}
              >
                <Plus size={15} aria-hidden="true" /> Add pin
              </button>
            </>
          )}
        </PropertyTab>
      </PropertyTabs>
      {error && <p role="alert" className="dialog-error">{error}</p>}
    </form>
  );
}

type SheetNavigationProps = {
  pages: readonly SheetPage[];
  currentId: string;
  disabled: boolean;
  composing: RefObject<boolean>;
  onNavigate: (id: string) => void;
};

const sheetName = (sheet: SheetPage) => (sheet.parentId ? sheet.name : 'Home');

export function schematicPagePath(pages: readonly SheetPage[], id: string) {
  const path: SheetPage[] = [];
  let page = pages.find(({ circuit }) => circuit.id === id);
  while (page) {
    path.unshift(page);
    const parentId: string | undefined = page.parentId;
    page = pages.find(({ circuit }) => circuit.id === parentId);
  }
  return path;
}

/** Use the same owning sheet in the picker and sent links. A sheet's own
 * label needs a description only when it would be ambiguous. */
export function referenceSheetDetails(pages: readonly SheetPage[]) {
  const names = new Map(pages.map(({ circuit, name }) => [circuit.id, name.slice(0, 256)]));
  const duplicates = pages.filter((page) =>
    pages.some((other) => other !== page && other.name === page.name),
  );
  const paths = duplicates.map(({ circuit }) => {
    const path = schematicPagePath(pages, circuit.id);
    return { id: circuit.id, path, title: path.map(sheetName).join(' › ') };
  });
  const details = new Map<string, string>();
  for (const { id, path, title } of paths) {
    if (!paths.some((other) => other.id !== id && other.title === title)) {
      details.set(id, title);
      continue;
    }
    const files = path
      .slice(1)
      .map(
        ({ blockId }, i) =>
          schematicSheetBlocks(path[i].circuit).find((block) => block.id === blockId)!.file,
      );
    details.set(id, title + ' · ' + files.join(' › '));
  }
  return ({ kind, sheetId }: DesignReference) =>
    details.get(sheetId) ?? (kind === 'sheet' ? undefined : names.get(sheetId));
}

function blockComposingKey(event: KeyboardEvent, composing: RefObject<boolean>) {
  if (!composing.current && !event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229)
    return false;
  event.preventDefault();
  event.stopPropagation();
  return true;
}

export function SchematicSheetPath({
  pages,
  currentId,
  disabled,
  composing,
  onNavigate,
}: SheetNavigationProps) {
  const path = schematicPagePath(pages, currentId);
  if (path.length < 2) return null;

  return (
    <nav
      className="sheet-path"
      aria-label="Sheet path"
      title={path.map(sheetName).join(' › ')}
      onKeyDownCapture={(event) => blockComposingKey(event, composing)}
    >
      {path.map((sheet, index) => (
        <span className="sheet-path-segment" key={sheet.circuit.id}>
          {index > 0 && <ChevronRight size={12} aria-hidden="true" />}
          {sheet.circuit.id === currentId ? (
            <span aria-current="page">{sheetName(sheet)}</span>
          ) : (
            <button
              type="button"
              className="sheet-path-step"
              disabled={disabled}
              onClick={() => {
                if (!composing.current) onNavigate(sheet.circuit.id);
              }}
            >
              {sheetName(sheet)}
            </button>
          )}
        </span>
      ))}
    </nav>
  );
}
