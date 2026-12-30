'use client';

import { useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { isCommandModifier, projectSaveShortcut } from '@/lib/command-modifier';
import type { SchematicNoteProperties as NotePatch } from '@/lib/schematic/edit';
import {
  isSchematicNoteStrokeType,
  schematicOutlineBounds,
  schematicNoteStrokeTypes,
  type schematicTexts,
  type schematicTextBoxes,
  type schematicPolylines,
} from '@/lib/schematic/text';
import { PropertyGrid } from '../layout/LayoutPropertyFields';
import QuantityInput from '../QuantityInput';
import Select from '../Select';

export type SchematicNoteTarget =
  | { kind: 'Annotation'; shape: ReturnType<typeof schematicTexts>[number] }
  | { kind: 'Rectangle' | 'Polyline'; shape: ReturnType<typeof schematicPolylines>[number] }
  | { kind: 'Text box'; shape: ReturnType<typeof schematicTextBoxes>[number] };

const lineStyleLabels = {
  default: 'Default',
  solid: 'Solid',
  dash: 'Dash',
  dot: 'Dot',
  dash_dot: 'Dash dot',
  dash_dot_dot: 'Dash dot dot',
};
const lineStyles = schematicNoteStrokeTypes.map((value) => ({
  value,
  label: lineStyleLabels[value],
}));

const quantityLabels = {
  x: 'X',
  y: 'Y',
  width: 'Width',
  height: 'Height',
  lineWidth: 'Stroke thickness',
  textSize: 'Text size',
};

type NoteProperty = keyof NotePatch;
type FieldDraft = { basis: string; value: string; error?: string };
export type SchematicNoteDraft = Partial<Record<NoteProperty, FieldDraft>>;

function noteProperties(note: SchematicNoteTarget) {
  const { kind, shape } = note;
  if (kind === 'Annotation')
    return { x: shape.x, y: shape.y, text: shape.text, textSize: shape.size };
  if (kind === 'Text box')
    return {
      x: shape.x,
      y: shape.y,
      width: shape.width,
      height: shape.height,
      lineWidth: shape.lineWidth,
      lineStyle: shape.lineType,
      text: shape.text,
      textSize: shape.size,
    };
  return {
    ...schematicOutlineBounds(shape.points),
    lineWidth: shape.width,
    lineStyle: shape.type,
  };
}

function propertyPatch(key: NoteProperty, value: string): NotePatch {
  if (key === 'text') return { text: value };
  if (key === 'lineStyle') {
    if (!isSchematicNoteStrokeType(value)) throw new Error('Choose a line style.');
    return { lineStyle: value };
  }
  const number = Number(value);
  if (!value.trim() || !Number.isFinite(number))
    throw new Error(`Enter a number for ${quantityLabels[key]}.`);
  return { [key]: number };
}

export default function SchematicNoteProperties({
  note,
  drafts,
  active,
  onCommit,
  onRequestSave,
}: {
  note: SchematicNoteTarget;
  drafts: Map<string, SchematicNoteDraft>;
  active: boolean;
  onCommit: (patch: NotePatch) => boolean;
  onRequestSave: (saveAs: boolean) => void;
}) {
  const properties = noteProperties(note);
  const draftKey = `${note.kind}:${note.shape.id}`;
  const [draft, setDraft] = useState<SchematicNoteDraft>(() => drafts.get(draftKey) ?? {});
  const composing = useRef(false);
  const changed = Object.keys(draft).length > 0;
  useLayoutEffect(() => {
    if (changed) drafts.set(draftKey, draft);
    else drafts.delete(draftKey);
  }, [changed, draft, draftKey, drafts]);

  function setFieldDraft(key: NoteProperty, next?: FieldDraft) {
    setDraft((previous) => {
      if (!next && !previous[key]) return previous;
      const copy = { ...previous };
      if (next) copy[key] = next;
      else delete copy[key];
      return copy;
    });
  }

  function change(key: NoteProperty, value: string) {
    if (!active) return;
    const current = String(properties[key]);
    setFieldDraft(
      key,
      value === current ? undefined : { basis: draft[key]?.basis ?? current, value },
    );
  }

  function commit(key: NoteProperty, selectedValue?: string) {
    if (!active || composing.current) return false;
    const current = String(properties[key]);
    const pending =
      selectedValue === undefined ? draft[key] : { basis: current, value: selectedValue };
    if (!pending) return true;
    if (pending.value === current) {
      setFieldDraft(key);
      return true;
    }
    if (pending.basis !== current) {
      setFieldDraft(key, {
        ...pending,
        basis: current,
        error: 'This property changed. Review your edit and confirm it again.',
      });
      return false;
    }
    try {
      if (!onCommit(propertyPatch(key, pending.value)))
        throw new Error('Could not save the property.');
      setFieldDraft(key);
      return true;
    } catch (error) {
      setFieldDraft(key, {
        ...pending,
        error: error instanceof Error ? error.message : 'Could not save the property.',
      });
      return false;
    }
  }

  function keyDown(event: KeyboardEvent<HTMLElement>, key: NoteProperty) {
    const command = isCommandModifier(event);
    const save = projectSaveShortcut(event);
    const enter = event.key === 'Enter' && (command || (key !== 'text' && !event.altKey));
    if (
      !active ||
      composing.current ||
      event.nativeEvent.isComposing ||
      event.nativeEvent.keyCode === 229
    ) {
      if (save) event.preventDefault();
      event.stopPropagation();
      return;
    }
    if (event.defaultPrevented) return;
    if (save || enter) {
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat && commit(key) && save) onRequestSave(save === 'saveAs');
    } else if (event.key === 'Escape' && draft[key]) {
      event.preventDefault();
      event.stopPropagation();
      setFieldDraft(key);
    }
  }

  function quantityField(key: keyof typeof quantityLabels) {
    const current = properties[key];
    if (current === undefined) return null;
    const label = quantityLabels[key];
    const degenerate =
      note.kind === 'Polyline' && (key === 'width' || key === 'height') && current === 0;
    return (
      <label key={key} className="layout-field">
        {label}
        <QuantityInput
          aria-label={label}
          type="number"
          unit="mm"
          decimalPlaces={2}
          step="any"
          value={draft[key]?.value ?? current}
          disabled={!active}
          readOnly={degenerate}
          aria-invalid={Boolean(draft[key]?.error)}
          onValueChange={(value) => change(key, value)}
          onBlur={() => commit(key)}
          onKeyDown={(event) => keyDown(event, key)}
        />
      </label>
    );
  }

  return (
    <section
      className="layout-property-section schematic-note-properties"
      data-pending-edit={changed}
      onCompositionStartCapture={() => {
        composing.current = true;
      }}
      onCompositionEndCapture={() => {
        composing.current = false;
      }}
    >
      {note.kind !== 'Annotation' && <h3>{note.kind}</h3>}
      {properties.text !== undefined && (
        <label className="annotation-input">
          Text
          <textarea
            aria-label={note.kind === 'Annotation' ? 'Annotation text' : 'Text box text'}
            value={draft.text?.value ?? properties.text}
            maxLength={4096}
            rows={note.kind === 'Annotation' ? 5 : 3}
            disabled={!active}
            aria-invalid={Boolean(draft.text?.error)}
            onChange={(event) => change('text', event.target.value)}
            onBlur={() => commit('text')}
            onKeyDown={(event) => keyDown(event, 'text')}
          />
        </label>
      )}
      {quantityField('textSize')}
      {properties.lineStyle !== undefined && (
        <div className="layout-property-select">
          <span>Line style</span>
          <Select
            label="Line style"
            options={lineStyles}
            value={draft.lineStyle?.value ?? properties.lineStyle}
            disabled={!active}
            onChange={(value) => commit('lineStyle', value)}
          />
        </div>
      )}
      {quantityField('lineWidth')}
      {note.kind !== 'Annotation' && (
        <PropertyGrid>
          {quantityField('width')}
          {quantityField('height')}
        </PropertyGrid>
      )}
      <PropertyGrid>
        {quantityField('x')}
        {quantityField('y')}
      </PropertyGrid>
      {Object.entries(draft).map(([key, field]) =>
        field.error ? (
          <p key={key} className="dialog-error" role="alert">
            {field.error}
          </p>
        ) : null,
      )}
    </section>
  );
}
