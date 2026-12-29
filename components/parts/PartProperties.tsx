'use client';
import { guardButtonActivation } from '../button-activation';
import QuantityInput from '../QuantityInput';
import {
  Fragment,
  type KeyboardEvent,
  type ReactNode,
  lazy,
  memo,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  Activity,
  Check,
  ChevronDown,
  Tags,
  FolderSearch,
  Plus,
  SlidersHorizontal,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type { Circuit, Part } from '@/lib/circuit';
import type { SheetPage } from '@/lib/schematic/hierarchy';
import { spiceCircuitForPages } from '@/plugins/spice-simulation/domain/spice';
import {
  componentPinCount,
  displayPartValue,
  footprintSearchTerm,
  onlineFootprintLibrary,
  partFields,
  partFootprint,
} from '@/lib/library/catalog';
import {
  preparePartProperties,
  simulationSourceProperties,
  type FieldRow,
} from '@/lib/part-properties';
import { participatesInSimulation } from '@/lib/simulation/participation';
import { isSimulationField } from '@/lib/simulation/fields';
import { storagePrimitive, initialConditionField } from '@/lib/simulation/initial-conditions';
import {
  simulationLibraryPath,
  simulationLibraryForPath,
  simulationLibraryDeclaration,
  simulationLibraryModelName,
  simulationComponentPresentation,
} from '@/lib/simulation/model-presentation';
import type { FootprintDetail } from '../library/LibraryChooser';
import ComponentRules from './ComponentRules';
import type { StartComponentRuleTargetPick } from './component-rule-target';
import DeferredDialog from '../DeferredDialog';
import Select from '../Select';
import { PropertyTab, PropertyTabs } from '../PropertyTabs';
import type { CapabilityHost } from '@/api/capabilities';
import type { SpiceModelCatalog, SpiceModelDeclaration } from '@/lib/bridge';
import {
  simulationModelSource,
  activePassiveModel,
  canSelectPassiveSimulationModel,
  isPassiveSimulationModel,
  passiveSimulationModels,
  basicSimulationAvailable,
  basicSimulationKind,
} from '@/lib/simulation/model-source';
import { externalModelBinding, validateExternalModelMapping } from '@/lib/simulation/model-binding';
import {
  prepareSimulationLibrarySelection,
  prepareSimulationModelSelection,
} from '@/lib/library/model-selection';

import { prepareSourceConversion } from '@/lib/simulation/source-conversion';
import type { SimulationSourceType } from '@/lib/simulation/source-parameters';
import { isCommandModifier } from '@/lib/command-modifier';

const LibraryChooser = lazy(() => import('../library/LibraryChooser'));
const SpiceModelChooser = lazy(
  () => import('@/plugins/spice-simulation/renderer/SpiceModelChooser'),
);

function withModelFields(
  rows: PropertyRow[],
  fields: Record<string, string | undefined>,
): PropertyRow[] {
  const seen = new Set(rows.map((row) => row.name));
  const next = rows.flatMap((row) =>
    !Object.hasOwn(fields, row.name)
      ? [row]
      : fields[row.name] === undefined
        ? []
        : [{ ...row, value: fields[row.name]! }],
  );
  for (const [name, value] of Object.entries(fields))
    if (value !== undefined && !seen.has(name))
      next.push({ name, value, simulation: true, label: name.replace(/^Sim\./, '') });
  return next;
}

function withPreparedModelFields(rows: PropertyRow[], fields: Record<string, string>) {
  const changes: Record<string, string | undefined> = { ...fields };
  for (const row of rows)
    if (!row.sourceKey && !Object.hasOwn(fields, row.name)) changes[row.name] = undefined;
  return withModelFields(rows, changes);
}

const simulationParameterLabels = new Map([
  ['OpenPE.InitialVoltage', 'Initial voltage (V)'],
  ['OpenPE.InitialCurrent', 'Initial current (A)'],
]);
const simulationParameterUnits = new Map([
  ['OpenPE.InitialVoltage', 'V'],
  ['OpenPE.InitialCurrent', 'A'],
]);
type PropertyRow = FieldRow & {
  simulation: boolean;
  label?: string;
  unit?: string;
  optional?: boolean;
  edited?: boolean;
};

function displayedSimulationValue(row: PropertyRow): string {
  return row.name === 'Sim.Name' ? row.value.replace(/^OPENPE_(?:DERIVED_)?/i, '') : row.value;
}

function propertyRows(part: Part): PropertyRow[] {
  const source = simulationSourceProperties(part);
  const primitive = storagePrimitive(part);
  // Keep the editing group stable until a name change is committed.
  const rows: PropertyRow[] = Object.entries({ Footprint: '', ...partFields(part) }).map(
    ([name, value]) => ({
      name,
      value,
      simulation: isSimulationField(name),
      label:
        simulationParameterLabels.get(name) ??
        (/^Sim\./i.test(name) ? name.replace(/^Sim\./i, '') : undefined),
    }),
  );
  if (primitive) {
    const name = initialConditionField(primitive);
    const initial = rows.find((row) => row.name === name);
    if (initial) initial.optional = true;
    else
      rows.push({
        name,
        value: '',
        simulation: true,
        optional: true,
        label: simulationParameterLabels.get(name),
      });
  }
  if (!source) return rows;
  const sourceRows: PropertyRow[] = source.rows.map((row) => ({ ...row, simulation: true }));
  return rows.some((row) => row.name === 'Sim.Params')
    ? rows.flatMap((row) => (row.name === 'Sim.Params' ? sourceRows : [row]))
    : [...rows, ...sourceRows];
}

function PartProperties({
  part,
  circuit,
  simulationPages,
  onSave,
  modelFields,
  geometryFields,
  tabAction,
  onRequestSave,
  capabilityHost,
  active = true,
  locked = false,
  powerTarget,
  spiceAvailable: spiceEnabled = false,
  onBuildModel,
  fileId,
  projectSource,
  getRevision,
  onPickRuleTarget,
  onDraftPendingChange,
}: {
  part: Part;
  modelFields?: ReactNode;
  geometryFields?: ReactNode;
  tabAction?: ReactNode;
  circuit?: Circuit;
  simulationPages?: readonly SheetPage[];
  active?: boolean;
  locked?: boolean;
  /** The Pulsim plugin supplies the fields and owns its analysis draft. */
  powerTarget?: (element: HTMLDivElement | null) => void;
  spiceAvailable?: boolean;
  onBuildModel?: () => void;
  fileId?: string;
  projectSource?: string;
  getRevision?: () => number;
  onPickRuleTarget?: StartComponentRuleTargetPick;
  onDraftPendingChange?: (pending: boolean) => void;
  onRequestSave?: (saveAs: boolean) => void;
  capabilityHost?: CapabilityHost;
  onSave: (
    ref: string,
    value: string,
    fields: Record<string, string>,
    footprintDetail?: FootprintDetail,
  ) => boolean;
}) {
  const spiceAvailable = spiceEnabled && participatesInSimulation(part);
  const fields = partFields(part);
  const footprintId = partFootprint(part);
  const footprintLibrary = onlineFootprintLibrary(footprintId);
  const presentation = useMemo(
    () =>
      spiceAvailable
        ? simulationComponentPresentation(
            part,
            simulationPages?.length ? spiceCircuitForPages(simulationPages) : circuit,
          )
        : { model: '', basicModel: '', initial: '' },
    [part, circuit, simulationPages, spiceAvailable],
  );
  const valueOwnsParams = part.value === '${SIM.PARAMS}' && !!fields['Sim.Params'];
  const visibleRow = (row: FieldRow) =>
    ![
      'LCSC',
      'MPN',
      'Sim.Device',
      'Sim.Type',
      'Sim.Pins',
      'Sim.Name',
      'Sim.Library',
      'OpenPE.ModelSource',
      'OpenPE.PassiveModel',
      'OpenPE.SourceType',
      'OpenPE.SeriesResistance',
      'OpenPE.Coupling',
    ].includes(row.name) &&
    !(
      externalModel &&
      (row.sourceKey ||
        (simulationParameterLabels.has(row.name) &&
          !(row.name === 'OpenPE.InitialVoltage' && rowFields['Sim.Device'] === 'C') &&
          !(row.name === 'OpenPE.InitialCurrent' && rowFields['Sim.Device'] === 'L')))
    ) &&
    (row.name !== 'OpenPE.InitialVoltage' || storagePrimitive(part) === 'C') &&
    (row.name !== 'OpenPE.InitialCurrent' || storagePrimitive(part) === 'L') &&
    !(valueOwnsParams && row.name === 'Sim.Params' && !row.sourceKey);
  const fieldsKey = JSON.stringify(fields);
  const snapshot = JSON.stringify([
    part.id,
    part.libId,
    part.unit,
    part.ref,
    part.value,
    fieldsKey,
  ]);
  const [basis, setBasis] = useState(snapshot);
  const [ref, setRef] = useState(part.ref),
    [value, setValue] = useState(() => displayPartValue(part));
  const [rows, setRows] = useState(() => propertyRows(part));
  const spiceValue = spiceAvailable && rows.some((row) => row.sourceKey);
  const newFieldName = useRef<HTMLInputElement>(null);
  const focusNewField = useRef(false);
  useLayoutEffect(() => {
    if (!focusNewField.current) return;
    focusNewField.current = false;
    const field = newFieldName.current;
    if (active && !locked && field?.getClientRects().length && !field.closest('[inert]'))
      field.focus({ preventScroll: true });
  }, [rows, active, locked]);
  const rowFields = Object.fromEntries(
    rows.filter((row) => !row.sourceKey).map((row) => [row.name, row.value]),
  );
  const externalModel = simulationModelSource(rowFields) === 'external';
  const basicAvailable = basicSimulationAvailable(part);
  const basicKind = basicSimulationKind(part);
  const passive = isPassiveSimulationModel(basicKind) ? basicKind : null;
  const passiveChoices = canSelectPassiveSimulationModel(part, circuit);
  const libraryPath = simulationLibraryPath(rowFields['Sim.Library'] || '');
  const libraryFilename = libraryPath.split(/[\\/]/).at(-1) || '';
  const externalName = rowFields['Sim.Name'] || '';
  const [catalog, setCatalog] = useState<SpiceModelCatalog | null>(null);
  const [mapping, setMapping] = useState<{
    declaration: SpiceModelDeclaration;
    binding: ReturnType<typeof externalModelBinding>;
    choices: Record<string, string>;
    snapshot: string;
    revision: number | undefined;
    catalog?: SpiceModelCatalog;
  } | null>(null);
  const declarations = catalog?.path === libraryPath ? catalog.models : [];
  const [picker, setPicker] = useState(false),
    [error, setError] = useState('');
  const [modelPicker, setModelPicker] = useState(false);
  const [modelBrowsing, setModelBrowsing] = useState(false);
  const modelBrowseButton = useRef<HTMLButtonElement>(null);
  const modelBrowseRequest = useRef(0);
  const composing = useRef(false);
  function guardPropertyAction(event: KeyboardEvent<HTMLDivElement>) {
    if (event.target instanceof HTMLButtonElement) guardButtonActivation(event, composing.current);
  }
  const pendingProperties = useMemo(() => {
    try {
      return !!preparePartProperties(part, ref, value, rows) || mapping !== null;
    } catch {
      return true;
    }
  }, [part, ref, value, rows, mapping]);
  useLayoutEffect(() => {
    onDraftPendingChange?.(pendingProperties);
    return () => onDraftPendingChange?.(false);
  }, [pendingProperties, onDraftPendingChange]);
  const geometryContainer = useRef<HTMLDivElement>(null);
  const update = (i: number, key: 'name' | 'value', text: string) =>
    active &&
    setRows((r) =>
      r.map((row, j) =>
        j === i ? { ...row, [key]: text, edited: key === 'value' ? true : row.edited } : row,
      ),
    );
  function reset() {
    setBasis(snapshot);
    setRef(part.ref);
    setValue(displayPartValue(part));
    setRows(propertyRows(part));
    setError('');
  }
  useLayoutEffect(() => {
    reset();
  }, [snapshot]);
  useLayoutEffect(() => {
    if (!active) setPicker(false);
  }, [active, spiceAvailable]);
  useLayoutEffect(() => {
    setCatalog(null);
    setMapping(null);
  }, [part.id, fileId]);
  useLayoutEffect(() => {
    setModelBrowsing(false);
    return () => {
      modelBrowseRequest.current++;
    };
  }, [active, locked, spiceAvailable, fileId, snapshot]);
  useLayoutEffect(() => {
    setModelPicker(false);
  }, [active, locked, spiceAvailable, fileId, part.id]);
  useEffect(() => {
    if (
      !active ||
      !spiceAvailable ||
      !fileId ||
      !libraryPath ||
      catalog?.path === libraryPath ||
      !window.openpe
    )
      return;
    let cancelled = false;
    const revision = getRevision?.();
    async function inspect() {
      try {
        if (typeof window.openpe?.inspectSpiceModel !== 'function')
          throw new Error('Restart OpenPE to load automatic SPICE model inspection.');
        const result = await window.openpe.inspectSpiceModel(fileId!, libraryPath);
        if (cancelled || getRevision?.() !== revision || !result) return;
        if (
          result.path !== libraryPath ||
          !Array.isArray(result.models) ||
          !Array.isArray(result.issues)
        )
          throw new Error('Invalid SPICE model inspection.');
        setCatalog(result);
        if (
          externalName &&
          !simulationLibraryDeclaration(rowFields['Sim.Library'] || '', externalName, result.models)
        )
          setError(
            `This library does not contain model "${simulationLibraryModelName(rowFields['Sim.Library'] || '', externalName)}". Choose a matching model.`,
          );
      } catch (reason) {
        if (!cancelled && getRevision?.() === revision)
          setError(reason instanceof Error ? reason.message : 'Could not inspect the model file.');
      }
    }
    void inspect();
    return () => {
      cancelled = true;
    };
  }, [active, spiceAvailable, fileId, part.id, libraryPath, snapshot, catalog]);
  function save(draftRows = rows, footprintDetail?: FootprintDetail): boolean {
    if (!active || locked || composing.current || basis !== snapshot) return false;
    try {
      const change = preparePartProperties(part, ref, value, draftRows);
      if (change && !onSave(change.ref, change.value, change.fields, footprintDetail)) {
        setError('The change could not be applied. Check the reference and field values.');
        return false;
      }
      setError('');
      if (draftRows.some((row) => row.optional && !row.value && row.edited))
        setRows(
          draftRows.map((row) => (row.optional && !row.value ? { ...row, edited: false } : row)),
        );
      return true;
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Invalid property values.');
      return false;
    }
  }

  async function browseModel() {
    if (!active || locked || !spiceAvailable || modelBrowsing || composing.current) return;
    if (!fileId || !window.openpe) {
      setError('Use the desktop app to browse model files.');
      return;
    }
    if (typeof window.openpe.chooseSpiceModel !== 'function') {
      setError('Restart OpenPE to load the native SPICE model picker.');
      return;
    }
    const request = ++modelBrowseRequest.current;
    const revision = getRevision?.();
    setModelBrowsing(true);
    try {
      const result = await window.openpe.chooseSpiceModel(fileId, libraryPath || undefined);
      if (request !== modelBrowseRequest.current || !result) return;
      if (getRevision?.() !== revision) {
        setError('The project changed. Choose the SPICE model again.');
        return;
      }
      if (
        typeof result.path !== 'string' ||
        !Array.isArray(result.models) ||
        !Array.isArray(result.issues)
      )
        throw new Error('Restart OpenPE to load SPICE model inspection.');
      setCatalog({
        path: result.path,
        models: result.models,
        issues: result.issues,
      });
      setMapping(null);
      const prepared = prepareSimulationLibrarySelection(
        part,
        rowFields,
        result.path,
        result.models,
      );
      const next = withPreparedModelFields(rows, prepared);
      setRows(next);
      save(next);
    } catch (reason) {
      if (request === modelBrowseRequest.current)
        setError(reason instanceof Error ? reason.message : 'Could not choose a model file.');
    } finally {
      if (request === modelBrowseRequest.current) setModelBrowsing(false);
    }
  }

  function selectedLibraryFields(result: SpiceModelCatalog, declaration: SpiceModelDeclaration) {
    const current = { ...rowFields };
    if (simulationLibraryPath(current['Sim.Library'] || '') === result.path) {
      // Selecting the official model must not retain a derivative of the same file.
      if (current['Sim.Library'] !== simulationLibraryForPath(result.path, ''))
        delete current['Sim.Library'];
      if (current['Sim.Name'] !== declaration.name) delete current['Sim.Name'];
    }
    return prepareSimulationLibrarySelection(part, current, result.path, result.models);
  }

  function chooseLibraryModel(
    result: SpiceModelCatalog,
    declaration: SpiceModelDeclaration,
    revision: number | undefined,
  ) {
    if (!active || locked || !spiceAvailable || basis !== snapshot || composing.current || !circuit)
      throw new Error('The component is unavailable. Reopen the model chooser.');
    if (getRevision?.() !== revision)
      throw new Error('The project changed. Choose the local model again.');
    const current = selectedLibraryFields(result, declaration);
    const binding = externalModelBinding(circuit, part, declaration, result.path);
    if (!binding.compatible) throw new Error(binding.reason || 'Incompatible with this component.');
    if (!binding.mapping && current['Sim.Name'] !== declaration.name) {
      setMapping({
        declaration,
        binding,
        choices: { ...binding.suggested },
        snapshot,
        revision,
        catalog: result,
      });
      setError('');
      return;
    }
    const next = withPreparedModelFields(
      rows,
      prepareSimulationModelSelection(circuit, part, current, {
        source: 'external',
        name: declaration.name,
        declarations: result.models,
        mapping:
          current['Sim.Name'] === declaration.name ? undefined : (binding.mapping ?? undefined),
      }),
    );
    if (!save(next)) throw new Error('The model binding could not be applied.');
    setCatalog(result);
    setRows(next);
    setMapping(null);
  }

  function parameterValue(row: PropertyRow) {
    if (row.value || row.edited || !row.optional) return row.value;
    const implicit = row.sourceKey ? '0' : presentation.initial;
    return implicit && Number.isFinite(Number(implicit)) ? implicit : '';
  }

  function selectModel(selection: string) {
    if (
      !active ||
      locked ||
      !spiceAvailable ||
      modelBrowsing ||
      composing.current ||
      basis !== snapshot
    )
      return;
    if (selection.startsWith('source:')) {
      try {
        const change = prepareSourceConversion(
          part,
          ref,
          value,
          rows,
          selection.slice(7) as SimulationSourceType,
        );
        if (change && !onSave(change.ref, change.value, change.fields))
          throw new Error('The source change could not be applied.');
        setMapping(null);
        setError('');
      } catch (reason) {
        setError(reason instanceof Error ? reason.message : 'Invalid source model.');
      }
      return;
    }
    const passiveModel = selection.startsWith('passive:') ? selection.slice(8) : undefined;
    if (
      selection === 'intrinsic' ||
      selection === 'unassigned' ||
      isPassiveSimulationModel(passiveModel)
    ) {
      try {
        const next = withPreparedModelFields(
          rows,
          prepareSimulationModelSelection(circuit, part, rowFields, {
            source: 'basic',
            passiveModel:
              selection === 'unassigned'
                ? null
                : isPassiveSimulationModel(passiveModel)
                  ? passiveModel
                  : undefined,
          }),
        );
        if (save(next)) {
          setRows(next);
          setMapping(null);
        }
      } catch (reason) {
        setError(reason instanceof Error ? reason.message : 'Invalid intrinsic model.');
      }
      return;
    }
    if (!selection.startsWith('external:') || !libraryPath) return;
    const name = selection.slice('external:'.length);
    const declaration = simulationLibraryDeclaration(
      rowFields['Sim.Library'] || '',
      name,
      declarations,
    );
    if (declaration && modelOptionDisabled(declaration)) return;
    if (catalog?.path === libraryPath && !declaration) {
      setError('This model is not declared in the selected library. Choose a matching model.');
      return;
    }
    if (name === externalName) {
      try {
        if (declaration && circuit) {
          const binding = externalModelBinding(circuit, part, declaration);
          if (!binding.compatible)
            throw new Error(binding.reason || 'This model is incompatible with the component.');
        }
        const next = withPreparedModelFields(
          rows,
          prepareSimulationModelSelection(circuit, part, rowFields, {
            source: 'external',
            name,
            declarations: catalog?.path === libraryPath ? declarations : undefined,
          }),
        );
        setMapping(null);
        setRows(next);
        save(next);
      } catch (reason) {
        setError(reason instanceof Error ? reason.message : 'Invalid model declaration.');
      }
      return;
    }
    if (!declaration || !circuit) {
      setError('Choose the model file again.');
      return;
    }
    try {
      const binding = externalModelBinding(circuit, part, declaration);
      if (!binding.compatible)
        throw new Error(binding.reason || 'This model is incompatible with the component.');
      if (!binding.mapping) {
        setMapping({
          declaration,
          binding,
          choices: { ...binding.suggested },
          snapshot,
          revision: getRevision?.(),
        });
        setError('');
        return;
      }
      const next = withPreparedModelFields(
        rows,
        prepareSimulationModelSelection(circuit, part, rowFields, {
          source: 'external',
          name,
          declarations,
          mapping: binding.mapping,
        }),
      );
      setMapping(null);
      setRows(next);
      save(next);
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Invalid model mapping.');
    }
  }

  function applyMapping() {
    if (!mapping || !circuit || !active || locked || !spiceAvailable || composing.current) return;
    if (mapping.snapshot !== snapshot || mapping.revision !== getRevision?.()) {
      setError('The component changed. Select the model again.');
      return;
    }
    try {
      validateExternalModelMapping(mapping.binding, mapping.choices);
      const next = withPreparedModelFields(
        rows,
        prepareSimulationModelSelection(
          circuit,
          part,
          mapping.catalog ? selectedLibraryFields(mapping.catalog, mapping.declaration) : rowFields,
          {
            source: 'external',
            name: mapping.declaration.name,
            declarations: [mapping.declaration],
            mapping: mapping.choices,
          },
        ),
      );
      if (save(next)) {
        if (mapping.catalog) setCatalog(mapping.catalog);
        setRows(next);
        setMapping(null);
      }
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Invalid model mapping.');
    }
  }

  function modelOptionLabel(name: string) {
    return name.replace(/^OPENPE_(?:DERIVED_)?/i, '');
  }

  function modelOptionIssue(declaration: SpiceModelDeclaration, library = libraryPath) {
    if (!circuit) return 'Component terminals are unavailable.';
    try {
      const binding = externalModelBinding(circuit, part, declaration, library);
      return binding.compatible ? '' : binding.reason || 'Incompatible with this component.';
    } catch (reason) {
      return reason instanceof Error ? reason.message : 'Invalid model declaration.';
    }
  }

  function modelOptionDisabled(declaration: SpiceModelDeclaration) {
    return !!modelOptionIssue(declaration);
  }

  function modelSelector() {
    const selectedPassive = activePassiveModel(rowFields) ?? passive;
    const storedPassive = rowFields['OpenPE.PassiveModel'];
    const retainedPassive = isPassiveSimulationModel(storedPassive) ? storedPassive : passive;
    const availablePassives = libraryPath
      ? retainedPassive
        ? [retainedPassive]
        : []
      : passiveSimulationModels;
    const unassigned = passiveChoices && !passive && !libraryPath;
    const currentBuiltin =
      !externalModel &&
      !basicAvailable &&
      !selectedPassive &&
      !unassigned &&
      !rowFields['OpenPE.ModelSource'];
    const sourceDevice = basicSimulationKind(part);
    const waveformSource = sourceDevice === 'V' || sourceDevice === 'I';
    const sourceType = rowFields['OpenPE.SourceType'] || simulationSourceProperties(part)?.type;
    const selection =
      mapping && !mapping.catalog
        ? `external:${mapping.declaration.name}`
        : currentBuiltin
          ? 'current'
          : !externalModel && (basicAvailable || selectedPassive || unassigned)
            ? waveformSource
              ? 'source:' + sourceType
              : selectedPassive
                ? 'passive:' + selectedPassive
                : unassigned
                  ? 'unassigned'
                  : 'intrinsic'
            : externalName && libraryPath
              ? `external:${externalName}`
              : '';
    const choices = [
      ...(waveformSource
        ? ['DC', 'PULSE', 'SIN'].map((type) => ({
            value: 'source:' + type,
            label: type + (sourceDevice === 'I' ? ' current source' : ' voltage source'),
            disabled: false,
          }))
        : passiveChoices
          ? availablePassives.map((model) => ({
              value: 'passive:' + model,
              label: 'ngspice ' + model,
              disabled: false,
            }))
          : basicAvailable
            ? [{ value: 'intrinsic', label: presentation.basicModel, disabled: false }]
            : []),
      ...(unassigned ? [{ value: 'unassigned', label: 'Unassigned', disabled: false }] : []),
      ...(currentBuiltin
        ? [{ value: 'current', label: presentation.basicModel, disabled: true }]
        : []),
      ...(externalName &&
      libraryPath &&
      (catalog?.path !== libraryPath ||
        simulationLibraryDeclaration(rowFields['Sim.Library'] || '', externalName, declarations)) &&
      !declarations.some((model) => model.name === externalName)
        ? [
            {
              value: 'external:' + externalName,
              label: modelOptionLabel(externalName),
              disabled: false,
            },
          ]
        : []),
      ...declarations.map((model) => {
        const issue = modelOptionIssue(model);
        return {
          value: 'external:' + model.name,
          label: modelOptionLabel(model.name),
          disabled: !!issue,
          muted: !!issue,
        };
      }),
    ].sort((a, b) => Number(b.value === selection) - Number(a.value === selection));
    return (
      <>
        <div className="property-file-models">
          <span>
            File
            {onBuildModel && (
              <button
                type="button"
                className="icon-button"
                aria-label="Create SPICE model file with Agent"
                title="Create SPICE model file with Agent"
                disabled={
                  !active || locked || !spiceAvailable || modelBrowsing || basis !== snapshot
                }
                onClick={onBuildModel}
              >
                <Sparkles size={16} aria-hidden />
              </button>
            )}
          </span>
          <div className="property-model-choice">
            <input
              className="property-model-path"
              aria-label="Model library"
              value={libraryFilename}
              title={libraryPath}
              placeholder="Choose file"
              readOnly
            />
            <button
              ref={modelBrowseButton}
              type="button"
              className="icon-button"
              aria-label="Browse SPICE models"
              title="Choose local SPICE model"
              disabled={!active || locked || !spiceAvailable || modelBrowsing}
              aria-busy={modelBrowsing}
              aria-haspopup="dialog"
              onClick={() => {
                if (!composing.current) setModelPicker(true);
              }}
            >
              <FolderSearch size={17} />
            </button>
          </div>
        </div>
        <div className="property-file-models">
          <span>Model</span>
          <Select
            label="Simulation model"
            value={selection}
            placeholder={
              catalog?.path !== libraryPath
                ? libraryPath
                  ? 'Browse file to list models'
                  : 'Choose model'
                : declarations.length
                  ? 'Choose model from file'
                  : 'No models found'
            }
            active={active && spiceAvailable && !modelBrowsing}
            disabled={!choices.length}
            options={choices}
            onChange={selectModel}
            popupClassName="property-model-menu"
            popupMatchWidth="trigger"
            popupMaxHeight={240}
          />
        </div>
        {catalog?.path === libraryPath && catalog.issues.length > 0 && (
          <span
            className="property-model-file"
            role="status"
            title={catalog.issues.join(' ').slice(0, 2048)}
          >
            {catalog.issues.length} unavailable {catalog.issues.length === 1 ? 'model' : 'models'}
          </span>
        )}
        {mapping && (
          <section className="property-model-mapping">
            <h3>{mapping.catalog ? `Pins · ${mapping.declaration.name}` : 'Pins'}</h3>
            {mapping.binding.terminals.map((terminal) => (
              <label key={terminal}>
                {terminal}
                <select
                  autoFocus={terminal === mapping.binding.terminals[0]}
                  aria-label={`Map ${terminal}`}
                  value={mapping.choices[terminal] || ''}
                  disabled={!active || !spiceAvailable}
                  onChange={(event) =>
                    setMapping(
                      (current) =>
                        current && {
                          ...current,
                          choices: { ...current.choices, [terminal]: event.target.value },
                        },
                    )
                  }
                >
                  <option value="">Choose pin</option>
                  {mapping.binding.symbolPins.map((pin) => (
                    <option key={pin.number} value={pin.number}>
                      {pin.number} · {pin.name}
                    </option>
                  ))}
                </select>
                <ChevronDown className="select-chevron" size={14} aria-hidden />
              </label>
            ))}
            <div className="property-model-mapping-actions">
              <button
                type="button"
                className="icon-button property-apply-action"
                aria-label="Apply model"
                title="Apply model"
                onClick={applyMapping}
                disabled={!active || !spiceAvailable}
              >
                <Check size={17} aria-hidden="true" />
              </button>
              <button
                type="button"
                className="dialog-button quiet dialog-footer-text"
                aria-label="Cancel mapping"
                title="Cancel mapping"
                disabled={!active || !spiceAvailable}
                onClick={() => {
                  if (!composing.current) setMapping(null);
                }}
              >
                Cancel
              </button>
            </div>
          </section>
        )}
      </>
    );
  }

  function renderFields(simulation: boolean) {
    const displayedRows = rows.map((row, i) => ({ row, i }));
    return displayedRows.map(
      ({ row, i }) =>
        row.simulation === simulation &&
        visibleRow(row) && (
          <Fragment key={i}>
            <div
              className={`property-field${!simulation && row.name === 'Footprint' ? ' property-resource-field' : ''}${simulation ? ' property-simulation-field' : ''}${simulation && row.name === 'Sim.Library' ? ' property-simulation-library' : ''}${simulationParameterLabels.has(row.name) || row.sourceKey ? ' property-simulation-parameter' : ''}`}
              key={i}
            >
              {simulation && row.name === 'Sim.Library' ? null : simulation || row.label ? (
                <span className="property-parameter-name" aria-description={row.label || row.name}>
                  {simulationParameterLabels.has(row.name) || row.sourceKey
                    ? row.label?.replace(/ \([^)]*\)$/, '')
                    : row.label || row.name}
                </span>
              ) : (
                <input
                  ref={row.fresh && i === rows.length - 1 ? newFieldName : undefined}
                  className="property-field-name"
                  aria-label={`Field ${i + 1} name`}
                  aria-description={row.name}
                  placeholder="Name"
                  value={row.name}
                  readOnly={['Footprint', 'Datasheet'].includes(row.name)}
                  disabled={!active}
                  onChange={(e) => update(i, 'name', e.target.value)}
                />
              )}
              {simulationParameterLabels.has(row.name) || row.sourceKey ? (
                <div className="property-simulation-value">
                  <QuantityInput
                    decimalPlaces={2}
                    unit={row.unit || simulationParameterUnits.get(row.name)}
                    autoScale
                    className="property-field-value"
                    aria-label={row.label || row.name}
                    value={parameterValue(row)}
                    placeholder={
                      row.optional
                        ? row.sourceKey
                          ? '0'
                          : presentation.initial
                        : row.sourceKey
                          ? 'Value'
                          : undefined
                    }
                    title={
                      row.optional && !row.value
                        ? row.sourceKey
                          ? '0'
                          : presentation.initial === 'Computed'
                            ? 'Calculated from the circuit operating point.'
                            : presentation.initial
                        : undefined
                    }
                    disabled={!active || !spiceAvailable}
                    onValueChange={(inputValue) => update(i, 'value', inputValue)}
                  />
                </div>
              ) : simulation ? (
                <span
                  className="property-readonly-value"
                  aria-label={row.label || row.name}
                  title={displayedSimulationValue(row)}
                >
                  {displayedSimulationValue(row) || '—'}
                </span>
              ) : (
                <input
                  className={`property-field-value${['Datasheet', 'Description'].includes(row.name) ? ' property-field-prose' : ''}`}
                  aria-label={row.label || row.name || `Field ${i + 1} value`}
                  aria-description={row.value}
                  title={row.name === 'Footprint' ? row.value : undefined}
                  placeholder={
                    row.name === 'Footprint' ? 'Unassigned' : row.fresh ? 'Value' : undefined
                  }
                  value={row.value}
                  disabled={!active}
                  onChange={(e) => update(i, 'value', e.target.value)}
                />
              )}
              {simulation ? null : row.name === 'Footprint' ? (
                <button
                  type="button"
                  className="icon-button"
                  aria-label="Browse footprints"
                  title="Browse footprints"
                  disabled={!active}
                  onClick={() => setPicker(true)}
                >
                  <FolderSearch size={17} />
                </button>
              ) : (
                <button
                  type="button"
                  className="icon-button"
                  aria-label={`Remove field ${row.label || row.name || i + 1}`}
                  title="Remove field"
                  data-edit-action
                  disabled={!active}
                  onClick={() => {
                    if (!active || locked || composing.current) return;
                    const next = rows.filter((_, j) => i !== j);
                    setRows(next);
                    save(next);
                  }}
                >
                  <Trash2 size={17} />
                </button>
              )}
            </div>
            {!simulation && row.name === 'Footprint' ? modelFields : null}
          </Fragment>
        ),
    );
  }

  return (
    <>
      <div
        className="part-properties"
        data-pending-edit={pendingProperties}
        onPointerDownCapture={(event) => {
          if (
            composing.current &&
            event.target instanceof Element &&
            event.target.closest('button')
          )
            event.preventDefault();
        }}
        onClickCapture={(event) => {
          if (
            composing.current &&
            event.target instanceof Element &&
            event.target.closest('button')
          ) {
            event.preventDefault();
            event.stopPropagation();
          }
        }}
        onKeyDownCapture={guardPropertyAction}
        onKeyUpCapture={guardPropertyAction}
        onCompositionStart={(event) => {
          if (geometryContainer.current?.contains(event.target as Node)) return;
          composing.current = true;
        }}
        onCompositionEnd={(event) => {
          if (geometryContainer.current?.contains(event.target as Node)) return;
          composing.current = false;
        }}
        onBlur={(event) => {
          if (geometryContainer.current?.contains(event.target)) return;
          if (event.target instanceof HTMLInputElement) save();
        }}
        onKeyDown={(event) => {
          if (
            geometryContainer.current?.contains(event.target as Node) ||
            (event.target instanceof Element && event.target.closest('.property-tabs-action'))
          )
            return;
          if (
            !active ||
            composing.current ||
            event.nativeEvent.isComposing ||
            event.nativeEvent.keyCode === 229
          ) {
            if (
              !active ||
              event.key === 'Enter' ||
              event.key === 'Escape' ||
              (isCommandModifier(event) && event.key.toLowerCase() === 's')
            )
              event.preventDefault();
            event.stopPropagation();
            return;
          }
          if (
            onRequestSave &&
            event.target instanceof HTMLInputElement &&
            isCommandModifier(event) &&
            event.key.toLowerCase() === 's'
          ) {
            event.preventDefault();
            event.stopPropagation();
            if (save()) onRequestSave(event.shiftKey);
            return;
          }
          if (event.key === 'Enter' && event.target instanceof HTMLInputElement) {
            event.preventDefault();
            event.target.blur();
          }
          if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            reset();
          }
        }}
      >
        <PropertyTabs locked={locked} action={tabAction}>
          <PropertyTab label="General" icon={SlidersHorizontal}>
            <div className="property-primary">
              <label>
                Reference
                <input
                  aria-label="Component reference"
                  aria-invalid={Boolean(error && !ref.trim()) || undefined}
                  value={ref}
                  disabled={!active}
                  onChange={(e) => {
                    if (active) setRef(e.target.value);
                  }}
                />
              </label>
              <label>
                {spiceValue ? 'Value (SPICE)' : 'Value'}
                <input
                  aria-label="Component value"
                  aria-invalid={Boolean(error && !value.trim()) || undefined}
                  aria-description={
                    spiceValue ? 'Source parameters are on the SPICE tab.' : undefined
                  }
                  readOnly={spiceValue}
                  value={value}
                  disabled={!active}
                  onChange={(e) => {
                    if (active) setValue(e.target.value);
                  }}
                />
              </label>
            </div>
            <div className="property-fields">
              {renderFields(false)}
              <button
                type="button"
                className="property-add-field"
                data-edit-action
                disabled={!active}
                onClick={() => {
                  if (!active || locked || composing.current) return;
                  focusNewField.current = true;
                  setRows([...rows, { name: '', value: '', fresh: true, simulation: false }]);
                }}
              >
                <Plus size={15} />
                Add field
              </button>
            </div>
            {geometryFields && <div ref={geometryContainer}>{geometryFields}</div>}
          </PropertyTab>
          <PropertyTab label="Setup" icon={Tags}>
            {(visible) => (
              <ComponentRules
                key={`${circuit?.id}:${part.id}`}
                fileId={circuit?.id}
                partId={part.id}
                active={active && visible}
                locked={locked}
                host={capabilityHost}
                getRevision={getRevision}
                onPickTarget={onPickRuleTarget}
                onRequestSave={onRequestSave}
              />
            )}
          </PropertyTab>
          {powerTarget && (
            <PropertyTab label="Pulsim" icon={Activity}>
              <div className="pulsim-settings" data-part={part.id} ref={powerTarget} />
            </PropertyTab>
          )}
          {spiceAvailable && (
            <PropertyTab label="SPICE" icon={Activity}>
              <div className="property-simulation">
                {modelSelector()}
                <div className="property-fields">{renderFields(true)}</div>
              </div>
            </PropertyTab>
          )}
        </PropertyTabs>
        {error && (
          <p className="dialog-error" role="alert">
            {error}
          </p>
        )}
      </div>
      {modelPicker && active && !locked && spiceAvailable && (
        <DeferredDialog title="Choose local SPICE model" onClose={() => setModelPicker(false)}>
          <SpiceModelChooser
            component={`${part.ref} · ${displayPartValue(part)}`}
            fileId={fileId}
            getRevision={getRevision}
            modelIssue={modelOptionIssue}
            onClose={() => setModelPicker(false)}
            onBrowse={() => {
              setModelPicker(false);
              void browseModel();
            }}
            onChoose={chooseLibraryModel}
          />
        </DeferredDialog>
      )}
      {picker && active && (
        <DeferredDialog title="Choose footprint" onClose={() => setPicker(false)}>
          <LibraryChooser
            capabilityHost={capabilityHost}
            kind="footprints"
            targetCount={componentPinCount(circuit, part)}
            initialSearch={footprintSearchTerm(footprintId)}
            initialLibrary={footprintLibrary}
            initialFootprintId={footprintLibrary ? footprintId : undefined}
            projectSource={projectSource}
            fileId={fileId}
            onClose={() => setPicker(false)}
            onChoose={(detail) => {
              if (!('pads' in detail && 'models' in detail)) return;
              const i = rows.findIndex((r) => r.name === 'Footprint');
              const next =
                i >= 0
                  ? rows.map((row, j) => (j === i ? { ...row, value: detail.id } : row))
                  : [...rows, { name: 'Footprint', value: detail.id, simulation: false }];
              if (save(next, detail)) setRows(next);
              setPicker(false);
            }}
          />
        </DeferredDialog>
      )}
    </>
  );
}

// Pose inputs live beside this form. Moving a component retains its property
// drafts, while every association used to interpret or save fields stays exact.
export default memo(
  PartProperties,
  (previous, next) =>
    previous.onSave === next.onSave &&
    previous.onDraftPendingChange === next.onDraftPendingChange &&
    previous.modelFields === next.modelFields &&
    previous.tabAction === next.tabAction &&
    previous.circuit === next.circuit &&
    previous.onRequestSave === next.onRequestSave &&
    previous.active === next.active &&
    previous.locked === next.locked &&
    previous.powerTarget === next.powerTarget &&
    previous.spiceAvailable === next.spiceAvailable &&
    previous.onBuildModel === next.onBuildModel &&
    previous.fileId === next.fileId &&
    previous.projectSource === next.projectSource &&
    previous.getRevision === next.getRevision &&
    previous.onPickRuleTarget === next.onPickRuleTarget &&
    previous.capabilityHost === next.capabilityHost &&
    previous.part.id === next.part.id &&
    previous.part.libId === next.part.libId &&
    previous.part.unit === next.part.unit &&
    previous.part.ref === next.part.ref &&
    previous.part.value === next.part.value &&
    previous.part.raw === next.part.raw &&
    previous.part.fields === next.part.fields &&
    previous.part.excludeFromSimulation === next.part.excludeFromSimulation &&
    previous.part.mirror === next.part.mirror,
);
