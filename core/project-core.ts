import { participatesInSimulation } from '../lib/simulation/participation';
import { compileCapabilitySchema, type CapabilityValidation } from '../api/capability-schema';
import type { CapabilityActor, CapabilityLevel } from '../api/capabilities';
import { assertPCBGroupLockEdits, assertPCBLockedEdits } from '../lib/pcb/lock';
import {
  applyNativeSourceEdits,
  assertNativeSourceEdit,
  assertSourceDraft,
  nativeSourceEdits,
} from '../lib/project/source-draft';
import { MAX_NATIVE_PCB_BYTES, MAX_NATIVE_PCB_NODES } from '../lib/project/size-limits';
import { prepareNetDeletion, type NetTarget } from '../lib/project/net-delete';
import { type Circuit, type Point, uid } from '../lib/circuit';
import {
  createProject,
  findSchematic,
  MAX_PROJECT_BYTES,
  parseProject,
  prepareProjectSource,
  type Project,
  releaseProjectSourceText,
  replaceSchematic,
  sameProjectSource,
  serializeProject,
} from '../lib/project/model';
import {
  assertImportedPCBCopperUnchanged,
  hasNativePCBTeardrops,
  type PCB,
  invalidatePCBFill,
  pcbFillInputsChanged,
} from '../lib/pcb/board';
import { createEmptyPCB } from '../lib/pcb/layout';
import {
  isPCBTeardropEdit,
  preparePCBTeardropsAsync,
  refreshTeardropAttachments,
  type PCBTeardropInput,
} from '../lib/pcb/teardrop-edit';
import { assertNativePCBArtworkUnchanged } from '../lib/pcb/text';
import {
  pcbFillRuleInputsChanged,
  planPCBFillRefresh,
  refreshPCBFill,
  type PCBFillPlan,
} from '../lib/pcb/fill/solve';
import {
  applyPCBFillContours,
  type PCBFillContours,
  type PCBFillSolver,
} from '../lib/pcb/fill/preparation';
import type { PCBRuleChecker } from '../lib/pcb/checks/rule-check';
import { pcbDRCRuleContext, pcbFillRuleContext } from '../lib/pcb/clearance-sources';
import { partFields, displayPartValue } from '../lib/library/catalog';
import { preparePartGeometry, preparePartProperties, type FieldRow } from '../lib/part-properties';
import {
  MAX_TAG_NAME,
  MAX_COMPONENT_TAGS,
  MAX_TAG_MEMBERSHIPS,
  assignComponentTags,
  SPICE_TAG,
  PULSIM_TAG,
  simulationTags,
  isSystemTag,
  pulsimTag,
  tagComponents,
  componentTagState,
  editComponentTag,
  type TagAssignment,
  type TagEdit,
  reconcileComponentTags,
} from '../lib/component-tags';
import {
  componentClearance,
  componentRuleState,
  MAX_COMPONENT_DISTANCE_MM,
  MAX_COMPONENT_RULES,
  reconcileComponentRulePads,
  reconcileComponentRuleParts,
  replaceComponentRuleBounds,
  replaceComponentRules,
} from '../lib/component-rules';
import {
  DEFAULT_PAD_RULE_PAGE_SIZE,
  describePadPlacementRules,
  MAX_PAD_PLACEMENT_RULES,
  MAX_PAD_RULE_PAGE_SIZE,
  padPlacementRuleState,
  padRuleTargetKinds,
  reconcilePadPlacementRules,
  replacePadPlacementRules,
} from '../lib/pad-placement-rules';
import { placementDistanceDirections, placementDistanceKeys } from '../lib/placement-distance';
import { applyProposal, extractProposal } from '../lib/agent/proposals';
import {
  duplicateSelection,
  moveSelection,
  moveText,
  placeNoConnect,
  pasteSchematicSelection,
  prepareSchematicNoteProperties,
  removeSelection,
  rerouteSelectionConnections,
  saveAnnotation,
  saveLabel,
  simplifyWires,
  transformSelection,
} from '../lib/schematic/edit';
import { commitWireRoute, commitWireRoutes } from '../lib/schematic/wiring';
import { schematicDrafting } from '../lib/schematic/drafting';
import { schematicConnectivity } from '../lib/schematic/connectivity';
import { assertSheetConnectivity } from '../lib/schematic/sheet-extract';
import { maxSheetPins, schematicSheetBlocks, sheetPinShapes } from '../lib/schematic/hierarchy';
import { previewSchematicMove } from '../lib/schematic/move';
import {
  moveSchematicSheetPin,
  resizeSchematicSheet,
  schematicSheetResizeDirections,
} from '../lib/schematic/sheet-resize';
import { child, val } from '../lib/kicad/sexpr';
import {
  prepareSymbolDrawing,
  readSymbolDrawing,
  symbolDrawingSchema,
  type SymbolDrawingInput,
} from '../lib/schematic/symbol-drawing';
import {
  prepareFootprintDrawing,
  footprintDrawingSchema,
  type FootprintDrawingInput,
} from '../lib/footprint-drawing';
import layoutPropertySchemas from './layout-property-schemas';
import { schematicNoteStrokeTypes, schematicTexts } from '../lib/schematic/text';
import { prepareSchematicSection } from '../lib/schematic/section';
import { displayName, MAX_DISPLAY_NAME_LENGTH } from '../lib/display-name';
import { isOwnedPCB, isOwnedProjectNode, ownProject, ownProjectData } from '../lib/project/immutable';
import {
  maxPCBClearanceOverrides,
  pcbDesignRuleIds,
  pcbDesignRuleLimitKeys,
  pcbDesignRuleScopeKeys,
  schematicRuleIds,
  resolvePCBDesignRules,
  ruleSeveritySchema,
} from '../lib/design-rule-checks';
import {
  modelCadFromProject,
  modelCadGeometryKey,
  modelCadObjectSchema,
  modelCadRequiresPreparation,
  modelCadShape,
  newModelCadBooleanObject,
  validateModelCadObject,
  withModelCad,
  withModelCadBoard,
  type ModelCadObject,
  type ModelCadShape,
} from '../lib/assembly/cad/geometry';
import { extrudeModelCadSketch, modelCadSketchExtrusionSchema } from '../lib/assembly/cad/sketch';
import {
  machineModelCadSolid,
  machiningPartSchema,
  modelCadMachining,
  updateMachinedSolid,
} from '../lib/assembly/cad/machining';
import {
  getProjectComponentRules,
  projectComponentTags,
  setProjectComponentTags,
  getProjectPadPlacementRules,
  prepareSchematicSheet,
  extractSchematicSheet,
  updateSchematicSheet,
  type SchematicSheetUpdate,
  otherSheetReferences,
  projectNativeFiles,
  projectNativeFilesSnapshot,
  projectPCBDesignRules,
  projectSchematicPages,
  projectSchematicSymbols,
  projectWithNativeFiles,
  releaseNativeSourceText,
  setProjectComponentRules,
  setProjectPadPlacementRules,
  withNativePCBDesignRuleLimits,
  withNativeProjectName,
  validateKiCadProjectFiles,
  type KiCadProjectFiles,
} from '../lib/kicad/project';
import {
  executeLayout,
  planLayoutFill,
  requireLayoutBoard,
  layoutCommandDefinitions,
  layoutQueryDefinitions,
  queryLayout,
} from './layout-commands';

/** Private editor models are confined to the in-process adapter. Public queries
 * and project.replace use the existing canonical document format. */
type ProjectCoreSnapshot = {
  project: Project | null;
  source: string;
  sourceDraft: string | null;
  sourceError: string;
  revision: number;
  canUndo: boolean;
  canRedo: boolean;
  undoDepth: number;
  redoDepth: number;
  editingBlocked: string | null;
};
/** Attribution travels with the exact accepted transaction, never a pending request. */
export type ProjectEdit = Readonly<{ actor: CapabilityActor; command: string }>;
export type ReviewPoint = Readonly<{ project: Project }>;
export type ProjectCoreEvent = {
  type:
    | 'project.changed'
    | 'project.loaded'
    | 'project.materialized'
    | 'source.changed'
    | 'source.applied'
    | 'source.error'
    | 'history.changed'
    | 'core.availability';
  revision: number;
  snapshot: ProjectCoreSnapshot;
  edit?: ProjectEdit;
};
export type CoreDefinition = {
  id: string;
  description: string;
  inputSchema: Record<string, unknown>;
  level?: CapabilityLevel;
};
type CommitOrigin =
  'refill' | 'edit' | 'footprint-position' | 'sheet-create' | 'sheet-structure' | 'net-delete' | 'source' | 'history';
type ProjectCoreOptions = {
  draft?: string | null;
  nativeEntryName?: string;
  /** Pure preparation of a validated immutable snapshot. Library I/O belongs to the host adapter. */
  prepare?: (
    project: Project,
    previousProject: Project | null,
    retainSchematicPCB: boolean,
  ) => Project;
  /** Private pure geometry port. Document admission and publication stay here. */
  calculateCopper?: PCBFillSolver;
  /** An adapter may associate read-only derivatives with the exact immutable
   * result. This conveys neither acceptance nor a revision. */
  prepareCopperDisplay?: (board: PCB, calculation: PCBFillContours) => void;
  scheduleBoardSource?: (
    advance: () => boolean,
    signal: AbortSignal,
    positioning?: PCB,
  ) => Promise<void>;
  checkPCB?: PCBRuleChecker;
};

const text = { type: 'string', minLength: 1, maxLength: 4096 };
const identity = { type: 'string', minLength: 1, maxLength: 200 };
const point = {
  type: 'object',
  properties: {
    x: { type: 'number', minimum: -100000, maximum: 100000 },
    y: { type: 'number', minimum: -100000, maximum: 100000 },
  },
  required: ['x', 'y'],
  additionalProperties: false,
};
const ids = { type: 'array', items: identity, uniqueItems: true, maxItems: 30000 };
const sheet = { schematicId: identity };
const designRuleThresholdProperties = Object.fromEntries(
  pcbDesignRuleLimitKeys.map((key) => [key, { type: 'number', minimum: 0, maximum: 1000 }]),
);
const designRuleSettings = {
  type: 'object',
  properties: {
    ...designRuleThresholdProperties,
    scopes: {
      type: 'array',
      items: { type: 'string', enum: pcbDesignRuleScopeKeys },
      minItems: 1,
      maxItems: pcbDesignRuleScopeKeys.length,
      uniqueItems: true,
    },
    useZoneClearance: { type: 'boolean' },
    useKiCadClearance: { type: 'boolean' },
    severities: ruleSeveritySchema(pcbDesignRuleIds),
    clearanceOverrides: {
      type: 'array',
      maxItems: maxPCBClearanceOverrides,
      items: {
        type: 'object',
        properties: {
          key: identity,
          clearance: { type: 'number', minimum: 0, maximum: 1000 },
          enabled: { type: 'boolean' },
        },
        required: ['key', 'clearance'],
        additionalProperties: false,
      },
    },
  },
  additionalProperties: false,
};
const object = (properties: Record<string, unknown> = {}, required: string[] = []) => ({
  type: 'object',
  properties,
  required,
  additionalProperties: false,
});
export const schematicOrganizationInputSchema = object({
  ...sheet,
  moves: {
    type: 'array',
    maxItems: 32,
    items: object({
      ids: { ...ids, minItems: 1, maxItems: 256 },
      delta: point,
    }, ['ids', 'delta']),
  },
  simplify: { type: 'boolean' },
}, ['schematicId', 'moves']);
const netDeletionInput = object(
  { side: { enum: ['schematic', 'pcb'] }, name: { type: 'string', minLength: 1, maxLength: 4096 } },
  ['side', 'name'],
);
const tagFields = {
  tagId: identity,
  name: { type: 'string', minLength: 1, maxLength: MAX_TAG_NAME },
  color: { type: 'string', pattern: '^#[0-9a-fA-F]{6}$' },
};
export const schematicTagAssignmentInputSchema = object(
  {
    ...sheet,
    assignments: {
      type: 'array',
      minItems: 1,
      maxItems: MAX_COMPONENT_TAGS,
      items: object(
        { ...tagFields, partIds: { ...ids, minItems: 1, maxItems: MAX_TAG_MEMBERSHIPS } },
        ['tagId', 'partIds'],
      ),
    },
  },
  ['schematicId', 'assignments'],
);
const componentRuleOwner = { fileId: identity, partId: identity };
const componentDistance = { type: 'number', minimum: 0, maximum: MAX_COMPONENT_DISTANCE_MM };
const optionalComponentDistance = { ...componentDistance, type: ['number', 'null'] };
const placementRuleDistances = {
  minimumMm: { ...optionalComponentDistance, description: 'Minimum Euclidean gap (mm).' },
  maximumMm: { ...optionalComponentDistance, description: 'Maximum Euclidean gap (mm).' },
  minimumRoutedMm: {
    ...optionalComponentDistance,
    description:
      'Minimum shortest routed distance (mm) over existing copper, or null for Keep away guidance.',
  },
  maximumRoutedMm: {
    ...optionalComponentDistance,
    description:
      'Maximum shortest routed distance (mm) over existing copper, or null for Keep close guidance.',
  },
};
const placementRuleDistanceFields = {
  anyOf: placementDistanceKeys.map((key) => ({ required: [key] })),
  not: { anyOf: placementDistanceDirections.map((keys) => ({ required: [...keys] })) },
};
const componentRuleBounds = object({ clearanceMm: componentDistance });
const componentRuleRows = {
  type: 'array',
  maxItems: MAX_COMPONENT_RULES,
  items: {
    ...object(
      {
        targetId: identity,
        targetKind: { const: 'pad' },
        ...placementRuleDistances,
      },
      ['targetId'],
    ),
    ...placementRuleDistanceFields,
  },
};
const padRuleOwner = { padId: identity };
const padRuleRows = {
  type: 'array',
  maxItems: MAX_PAD_PLACEMENT_RULES,
  items: {
    ...object(
      {
        targetId: identity,
        targetKind: { type: 'string', enum: padRuleTargetKinds },
        ...placementRuleDistances,
      },
      ['targetId', 'targetKind'],
    ),
    ...placementRuleDistanceFields,
  },
};
const definition = (id: string, description: string, inputSchema = object()): CoreDefinition => ({
  id,
  description,
  inputSchema,
});
const objectCommand = (...args: Parameters<typeof definition>): CoreDefinition => ({
  ...definition(...args),
  level: 'object',
});
const operationCommand = (...args: Parameters<typeof definition>): CoreDefinition => ({
  ...definition(...args),
  level: 'operation',
});

export const coreQueryDefinitions: CoreDefinition[] = [
  ...layoutQueryDefinitions,
  definition(
    'schematic.symbol.get',
    'Read a supported single-unit component symbol as editable local drawing primitives and electrical pins. Unsupported geometry is preserved and rejected explicitly.',
    object({ ...sheet, partId: identity }, ['schematicId', 'partId']),
  ),
  definition(
    'modelCad.get',
    'Read the bounded box, cylinder, sphere, cone, extrusion and Boolean CAD objects for the PCB.',
    object({ boardId: identity }, ['boardId']),
  ),
  definition(
    'modelCad.machining',
    'Read the editable stock and cutters of a supported solid in its centred local frame for modelCad.machine.',
    object({ boardId: identity, objectId: identity }, ['boardId', 'objectId']),
  ),
  definition(
    'schematic.erc',
    'Check the selected schematic using the current Rule severities unless explicit overrides are provided.',
    object(
      { ...sheet, settings: object({ severities: ruleSeveritySchema(schematicRuleIds) }, []) },
      ['schematicId'],
    ),
  ),
  definition(
    'schematic.drafting',
    'Read exact transformed component pin anchors, body bounds, wires and advisory physical-island/label-join evidence for readable schematic drafting. This does not run ERC or change the design.',
    object(sheet, ['schematicId']),
  ),
  definition(
    'layout.drc',
    'Check the PCB using the current Rule severities, with optional millimetre thresholds, saved zones and KiCad clearance rules. Override values by source key from the result.',
    object({ boardId: identity, settings: designRuleSettings }, ['boardId']),
  ),
  definition(
    'project.snapshot',
    'Read canonical design, Source state and revision. Agent observations omit native backing and private draft text.',
  ),
  definition(
    'project.get',
    'Read canonical design. Agent observations omit private native backing.',
  ),
  definition(
    'project.source',
    'Read validated canonical JSON. Agent observations omit private native backing.',
  ),
  definition(
    'source.get',
    'Read validated Source and pending-edit status. Agent observations omit private backing, draft text and parser excerpts.',
  ),
  definition(
    'source.files',
    'Read native design text, including pending edits. Agent access excludes model and log resources.',
  ),
  definition('history.get', 'Read the available document undo and redo counts.'),
  definition('schematic.list', 'List the project schematic and its stable ID.'),
  definition(
    'schematic.get',
    'Read one schematic as a complete canonical single-file project.',
    object(sheet, ['schematicId']),
  ),
  definition(
    'project.net.delete.preview',
    'Preview deletion by exact net name in the schematic or PCB. Reports affected sheets, wires, labels, junctions, tracks, vias, zones and pad assignments. No edit.',
    netDeletionInput,
  ),
  definition(
    'part.tags.get',
    'List project tags, colors, component counts and assignments for one schematic component. An untagged component has no assigned rows.',
    object({ partId: identity }, ['partId']),
  ),
  definition(
    'part.rules.get',
    'Read a component’s inherited project clearance, saved placement rules, and eligible component or PCB pad targets. Pass the current schematic ID as fileId.',
    object(componentRuleOwner, ['fileId', 'partId']),
  ),
  definition(
    'pad.rules.get',
    'Read one PCB pad’s placement rules and eligible pad or footprint targets. A null bound records qualitative Keep away or Keep close guidance with the selected distance type.',
    object(padRuleOwner, ['padId']),
  ),
  definition(
    'pad.rules.list',
    'Read rules owned by PCB pads, including numerical constraints and qualitative placement guidance. Offset defaults to 0 and limit to 50. Follow nextOffset for additional rules. Use part.rules.get for rules owned by a component.',
    object({
      offset: { type: 'integer', minimum: 0, maximum: MAX_PAD_PLACEMENT_RULES },
      limit: { type: 'integer', minimum: 1, maximum: MAX_PAD_RULE_PAGE_SIZE },
    }),
  ),
  definition('core.state', 'Read revision and document/Source/undo availability.'),
];
const referencePointArray = layoutPropertySchemas.footprint.properties.referencePoints;
const { id: _referencePointId, ...referencePointProperties } = referencePointArray.items.properties;
const newFootprintDrawingProperties = {
  boardId: identity,
  name: { type: 'string', minLength: 1, maxLength: 80 },
  position: point,
  reference: text,
  value: { type: 'string', maxLength: 4096 },
  models: layoutPropertySchemas.footprint.properties.models,
  referencePoints: {
    ...referencePointArray,
    items: object(
      referencePointProperties,
      referencePointArray.items.required.filter((key) => key !== 'id'),
    ),
  },
  drawing: footprintDrawingSchema(layoutPropertySchemas),
};

export const coreCommandDefinitions: CoreDefinition[] = [
  ...layoutCommandDefinitions,
  objectCommand(
    'schematic.sheet.create',
    'Place a named hierarchical block and create its child in the project sheets/ folder with matching ports in one undo edit. Supply fileName as a .kicad_sch filename without a directory.',
    object(
      {
        ...sheet,
        name: { type: 'string', minLength: 1, maxLength: 128 },
        fileName: { type: 'string', minLength: 1, maxLength: 160 },
        position: point,
        pins: {
          type: 'array',
          maxItems: maxSheetPins,
          items: object(
            {
              name: { type: 'string', minLength: 1, maxLength: 128 },
              shape: { type: 'string', enum: sheetPinShapes },
            },
            ['name', 'shape'],
          ),
        },
      },
      ['schematicId', 'name', 'fileName', 'position', 'pins'],
    ),
  ),
  operationCommand(
    'schematic.sheet.extract',
    'Extract selected components into a child sheet in the project sheets/ folder. Preserve connections and infer its boundary pins in one undo edit.',
    object({ ...sheet, ids: { ...ids, minItems: 1 } }, ['schematicId', 'ids']),
  ),
  objectCommand(
    'schematic.sheet.update',
    'Update a subsheet name and its paired pin and port names or shapes. Supply every existing pin ID and omit the ID for each new pin.',
    object({
      ...sheet,
      blockId: identity,
      name: { type: 'string', minLength: 1, maxLength: 128 },
      pins: {
        type: 'array',
        maxItems: maxSheetPins,
        items: object({
          id: identity,
          name: { type: 'string', minLength: 1, maxLength: 128 },
          shape: { type: 'string', enum: sheetPinShapes },
        }, ['name', 'shape']),
      },
    }, ['schematicId', 'blockId', 'name', 'pins']),
  ),
  objectCommand(
    'schematic.sheet.resize',
    'Resize a sheet block from an edge or corner, keeping the opposite edges fixed. Parent pins stay on the frame and retain their connections.',
    object(
      {
        ...sheet,
        blockId: identity,
        width: { type: 'number', exclusiveMinimum: 0, maximum: 1e6 },
        height: { type: 'number', exclusiveMinimum: 0, maximum: 1e6 },
        handle: { type: 'string', enum: Object.keys(schematicSheetResizeDirections) },
      },
      ['schematicId', 'blockId', 'width', 'height'],
    ),
  ),
  objectCommand(
    'schematic.sheet.pin.move',
    'Move one parent sheet pin to the nearest frame edge. Snap along the edge and lead attached parent wires outside the frame back to their existing route.',
    object({ ...sheet, blockId: identity, pinId: identity, position: point }, [
      'schematicId', 'blockId', 'pinId', 'position',
    ]),
  ),
  operationCommand(
    'project.net.delete',
    'Delete an entire net by its exact name in the schematic or PCB. Removes wires, labels including power markers, junctions and corresponding PCB tracks, vias, copper zones and pad assignments together. Inspect project.net.delete.preview first. Preserves components and footprints.',
    netDeletionInput,
  ),
  objectCommand(
    'project.tags.delete',
    'Delete one entire custom project tag and all its component assignments in one undo edit. Use part.tags with assigned false to unassign only one component. Components and other tags are preserved.',
    object({ tagId: identity }, ['tagId']),
  ),
  objectCommand(
    'part.tags',
    'Assign or remove one tag on a schematic component. Read part.tags.get first. Create with a unique tagId, assigned true, name and #RRGGBB color. Edits to an assigned name or color affect all its members. Removing the last assignment deletes a custom tag. SPICE and Pulsim are permanent system tags with fixed names and colors.',
    object(
      {
        partId: identity,
        ...tagFields,
        assigned: { type: 'boolean' },
      },
      ['partId', 'tagId', 'assigned'],
    ),
  ),
  objectCommand(
    'layout.drc.settings',
    'Update native board-wide DRC minima and the optional inherited component clearance in one undo edit. Pass componentRuleBounds.clearanceMm in millimetres or an empty object to restore zero. Omitted settings retain their values. Refreshes affected saved pours without moving board objects.',
    object(
      { boardId: identity, thresholds: object(designRuleThresholdProperties), componentRuleBounds },
      ['boardId', 'thresholds'],
    ),
  ),
  objectCommand(
    'schematic.symbol.draw',
    'Create or edit one embedded single-unit symbol with rectangles, circles, polylines and electrical pins. A new primary-sheet symbol can include a linked footprint drawing with native reference points and prepared model references. Uses local millimetres and commits one project undo edit.',
    object(
      {
        ...sheet,
        partId: identity,
        name: { type: 'string', minLength: 1, maxLength: 80 },
        referencePrefix: { type: 'string', pattern: '^#?[A-Za-z][A-Za-z0-9_]{0,15}$' },
        value: { type: 'string', maxLength: 4096 },
        position: point,
        drawing: symbolDrawingSchema,
        footprint: object(newFootprintDrawingProperties, ['name', 'drawing']),
      },
      ['schematicId', 'name', 'drawing'],
    ),
  ),
  objectCommand(
    'layout.footprint.draw',
    'Create or edit an embedded footprint with local pads and graphics. A new package can include native reference points, prepared model references and a schematic link. Existing IDs, net assignments, reference points, models and route geometry are retained. One project undo edit.',
    object(
      {
        ...newFootprintDrawingProperties,
        footprintId: identity,
        partId: identity,
      },
      ['boardId', 'name', 'drawing'],
    ),
  ),
  operationCommand(
    'modelCad.machine',
    'Build or update one solid from box, cylinder or hexagonal stock and up to 31 subtractive cutters. Centers share a drawing origin in PCB mm. Rotate cutters at their centers and the finished part about the stock center in XYZ degrees. Use a smaller top diameter for countersinks. Use a fresh part UUID to add, or modelCad.machining to edit.',
    object(
      { boardId: identity, mode: { enum: ['add', 'update'] }, part: machiningPartSchema },
      ['boardId', 'mode', 'part'],
    ),
  ),
  operationCommand(
    'modelCad.sketch.extrude',
    'Extrude up to six ordered analytic sketch contours with selected-corner fillet/chamfer and planar Union, Difference or Intersection as one prepared undo edit.',
    object({ boardId: identity, sketch: modelCadSketchExtrusionSchema }, ['boardId', 'sketch']),
  ),
  objectCommand(
    'modelCad.add',
    'Add a validated CAD solid, preparing advanced geometry before one undo edit.',
    object({ boardId: identity, object: modelCadObjectSchema }, ['boardId', 'object']),
  ),
  objectCommand(
    'modelCad.update',
    'Replace a CAD solid. Set footprintId to represent a PCB package in Assembly in place of its STEP models. Omit footprintId to unlink.',
    object({ boardId: identity, object: modelCadObjectSchema }, ['boardId', 'object']),
  ),
  objectCommand(
    'modelCad.remove',
    'Remove selected CAD objects without changing the PCB.',
    object({ boardId: identity, ids: { ...ids, minItems: 1, maxItems: 64 } }, ['boardId', 'ids']),
  ),
  operationCommand(
    'modelCad.duplicate',
    'Duplicate selected CAD objects with fresh identities and a millimetre translation.',
    object(
      {
        boardId: identity,
        ids: { ...ids, minItems: 1, maxItems: 64 },
        offset: object(
          {
            x: { type: 'number', minimum: -100000, maximum: 100000 },
            y: { type: 'number', minimum: -100000, maximum: 100000 },
            z: { type: 'number', minimum: -100000, maximum: 100000 },
          },
          ['x', 'y', 'z'],
        ),
      },
      ['boardId', 'ids', 'offset'],
    ),
  ),
  operationCommand(
    'modelCad.boolean',
    'Combine two CAD bodies by union, difference or intersection as one prepared undo edit.',
    object(
      {
        boardId: identity,
        operation: { enum: ['union', 'difference', 'intersection'] },
        targetId: identity,
        toolId: identity,
        resultId: identity,
      },
      ['boardId', 'operation', 'targetId', 'toolId'],
    ),
  ),
  objectCommand(
    'project.rename',
    'Rename the project and native project settings as one undo edit.',
    object({ name: { type: 'string', minLength: 1, maxLength: MAX_DISPLAY_NAME_LENGTH } }, [
      'name',
    ]),
  ),
  definition(
    'project.replace',
    'Replace the complete project with validated current-format canonical JSON in one undo transaction.',
    object({ source: { type: 'string', maxLength: MAX_PROJECT_BYTES } }, ['source']),
  ),
  definition(
    'source.update',
    'Update the pending Source draft without changing the validated project.',
    object({ draft: { type: ['string', 'null'], maxLength: MAX_PROJECT_BYTES } }, ['draft']),
  ),
  definition(
    'source.apply',
    'Validate and apply the complete pending Source draft as one undo transaction.',
  ),
  definition(
    'source.updateFile',
    'Edit one native project file without applying any pending file edits.',
    object({ name: identity, source: { type: 'string', maxLength: MAX_NATIVE_PCB_BYTES } }, [
      'name',
      'source',
    ]),
  ),
  definition('source.discard', 'Discard pending Source text and its validation error.'),
  definition('history.undo', 'Undo one complete project transaction.'),
  definition('history.redo', 'Redo one complete project transaction.'),
  operationCommand(
    'schematic.operations',
    'Apply up to 100 validated setValue/addPart/removePart operations atomically.',
    object(
      {
        ...sheet,
        operations: {
          type: 'array',
          minItems: 1,
          maxItems: 100,
          items: {
            oneOf: [
              object(
                {
                  type: { const: 'setValue' },
                  ref: identity,
                  value: { type: 'string', minLength: 1, maxLength: 200 },
                },
                ['type', 'ref', 'value'],
              ),
              object(
                {
                  type: { const: 'addPart' },
                  kind: { enum: ['R', 'C', 'L', 'D', 'NMOS', 'GND', 'Port'] },
                  x: { type: 'number', minimum: -1000, maximum: 1000 },
                  y: { type: 'number', minimum: -1000, maximum: 1000 },
                  value: { type: 'string', maxLength: 200 },
                  section: { enum: ['hardware', 'simulation'] },
                },
                ['type', 'kind', 'x', 'y'],
              ),
              object({ type: { const: 'removePart' }, ref: identity }, ['type', 'ref']),
            ],
          },
        },
      },
      ['schematicId', 'operations'],
    ),
  ),
  objectCommand(
    'schematic.move',
    'Move selected objects, leaving unselected wires in place.',
    object({ ...sheet, ids, delta: point }, ['schematicId', 'ids', 'delta']),
  ),
  operationCommand(
    'schematic.drag',
    'Reposition selected components, child-sheet ports and other movable objects while rerouting attached wires to retain original electrical connections. Delta is in millimetres. Commits one undo transaction.',
    object({ ...sheet, ids, delta: point }, ['schematicId', 'ids', 'delta']),
  ),
  operationCommand(
    'schematic.tags.assign',
    'Add component tag memberships on one sheet in a single undo edit. Use one row per tag and at most 4096 part IDs in total. Supply name and #RRGGBB color only for a new tag ID. Existing assignments are preserved.',
    schematicTagAssignmentInputSchema,
  ),
  operationCommand(
    'schematic.organize',
    'Organize one schematic sheet in a single undo edit. Move groups of existing symbols or sheet blocks by millimetre deltas using connected drag and optionally simplify wires. Reject changes to electrical connectivity.',
    schematicOrganizationInputSchema,
  ),
  objectCommand(
    'schematic.transform',
    'Rotate or mirror selected objects in one transaction.',
    object(
      {
        ...sheet,
        ids,
        operation: { enum: ['rotate', 'rotateReverse', 'mirrorX', 'mirrorY'] },
        pivot: point,
      },
      ['schematicId', 'ids', 'operation'],
    ),
  ),
  operationCommand(
    'schematic.pose',
    'Commit a complete canvas pickup pose in one undo transaction: apply ordered rotations/mirrors around anchor, then translate anchor to target. connected retains attached wire networks; false leaves unselected wires in place.',
    object(
      {
        ...sheet,
        ids,
        anchor: point,
        target: point,
        operations: {
          type: 'array',
          maxItems: 128,
          items: { enum: ['rotate', 'rotateReverse', 'mirrorX', 'mirrorY'] },
        },
        connected: { type: 'boolean' },
      },
      ['schematicId', 'ids', 'anchor', 'target', 'operations', 'connected'],
    ),
  ),
  operationCommand(
    'schematic.delete',
    'Delete selected objects or parent sheet pins. Remove paired child ports and prune attached leads while preserving shared branches.',
    object({ ...sheet, ids }, ['schematicId', 'ids']),
  ),
  objectCommand(
    'schematic.duplicate',
    'Copy selected objects with fresh UUIDs/references and return their IDs.',
    object({ ...sheet, ids, delta: point }, ['schematicId', 'ids']),
  ),
  operationCommand(
    'schematic.paste',
    'Paste selected objects and native annotations from a retained canonical JSON source snapshot (source.get().source or JSON.stringify(project.get())) into the same schematic, preserving current objects and allocating fresh IDs/references in one undo transaction. Rejects changed embedded symbols.',
    object(
      {
        ...sheet,
        source: { type: 'string', maxLength: MAX_PROJECT_BYTES },
        ids,
        delta: point,
      },
      ['schematicId', 'source', 'ids', 'delta'],
    ),
  ),
  operationCommand(
    'schematic.wire',
    'Commit all wire-route legs together, splitting deliberate connections.',
    object({ ...sheet, points: { type: 'array', items: point, minItems: 2, maxItems: 30000 } }, [
      'schematicId',
      'points',
    ]),
  ),
  operationCommand(
    'schematic.wires',
    'Commit 1–100 explicitly drawn wire polylines in order as one undo edit, using the same route preparation as the canvas. Supply exact pin anchors and every bend; no placement or automatic routing is performed. At most 30,000 points total.',
    object(
      {
        ...sheet,
        routes: {
          type: 'array',
          minItems: 1,
          maxItems: 100,
          items: { type: 'array', items: point, minItems: 2, maxItems: 30000 },
        },
      },
      ['schematicId', 'routes'],
    ),
  ),
  objectCommand(
    'schematic.annotation',
    'Create a plain schematic annotation at a grid-snapped position, or update its text by ID.',
    object({ ...sheet, text, position: point, id: identity }, ['schematicId', 'text', 'position']),
  ),
  objectCommand(
    'schematic.note.properties',
    'Edit existing native schematic note or outline Properties by UUID. Plain text supports position, text and text size. Text boxes also support dimensions and stroke. Rectangles and polylines support geometry and stroke. Coordinates and sizes use exact millimetres.',
    object(
      {
        ...sheet,
        id: identity,
        changes: {
          ...object({
            ...point.properties,
            width: { type: 'number', minimum: 0, maximum: 200000 },
            height: { type: 'number', minimum: 0, maximum: 200000 },
            lineWidth: { type: 'number', minimum: 0, maximum: 100 },
            lineStyle: { type: 'string', enum: schematicNoteStrokeTypes },
            textSize: { type: 'number', exclusiveMinimum: 0, maximum: 1000 },
            text: { type: 'string', maxLength: 4096 },
          }),
          minProperties: 1,
        },
      },
      ['schematicId', 'id', 'changes'],
    ),
  ),
  objectCommand(
    'schematic.label',
    'Create a local/global net label or edit its name, position and global shape using Properties rules.',
    object(
      {
        ...sheet,
        id: identity,
        text,
        position: point,
        scope: { const: 'global' },
        shape: { enum: ['input', 'output', 'bidirectional', 'tri_state', 'passive'] },
      },
      ['schematicId'],
    ),
  ),
  objectCommand(
    'schematic.noConnect',
    'Place a no-connect marker on an existing component pin; an existing marker is retained.',
    object({ ...sheet, position: point }, ['schematicId', 'position']),
  ),
  objectCommand(
    'schematic.text.position',
    'Set a component Reference/Value/Sim.Params, sheet name or annotation position on the schematic grid.',
    object({ ...sheet, id: identity, position: point }, ['schematicId', 'id', 'position']),
  ),
  operationCommand(
    'schematic.simplify',
    'Simplify wires using the same topology-preserving preparation as the canvas menu.',
    object(sheet, ['schematicId']),
  ),
  objectCommand(
    'part.properties',
    'Edit a component and its shared units by stable ID using the same value/field rules as Properties.',
    object(
      {
        ...sheet,
        partId: identity,
        reference: identity,
        value: text,
        fields: {
          type: 'array',
          maxItems: 200,
          items: object(
            {
              name: { type: 'string', maxLength: 4096 },
              value: { type: 'string', maxLength: 4096 },
              fresh: { type: 'boolean' },
            },
            ['name', 'value'],
          ),
        },
        position: point,
        rotation: { type: 'number', minimum: -360, maximum: 360 },
      },
      ['schematicId', 'partId'],
    ),
  ),
  objectCommand(
    'part.section',
    'Set native board inclusion for a component and its shared units. Real (hardware) also requires an assigned Footprint; Virtual (simulation) includes every unassigned component. SPICE participation and model binding stay independent.',
    object({ ...sheet, partId: identity, section: { enum: ['hardware', 'simulation'] } }, [
      'schematicId',
      'partId',
      'section',
    ]),
  ),
  objectCommand(
    'part.rules',
    'Replace a component’s placement rules using target IDs from part.rules.get. Pass its schematic ID as fileId and use targetKind pad for a PCB pad. An empty array clears local rules. Choose one distance type per direction and default to shortest routed distance over existing copper. A null routed bound records qualitative guidance. For Euclidean component bounds, a null minimum inherits project clearance and a null maximum keeps the direction without a numerical maximum. A null Euclidean pad bound records qualitative guidance.',
    object({ ...componentRuleOwner, rules: componentRuleRows }, ['fileId', 'partId', 'rules']),
  ),
  objectCommand(
    'pad.rules',
    'Replace a PCB pad’s placement rules in one edit. Use pad.rules.get for target IDs and send targetKind pad or footprint. An empty array clears rules. Choose one distance type per direction and default to shortest routed distance over existing copper. Numeric Euclidean and shortest routed bounds feed placement DRC. A null bound records qualitative Keep away or Keep close guidance with the selected distance type.',
    object({ ...padRuleOwner, rules: padRuleRows }, ['padId', 'rules']),
  ),
  objectCommand(
    'part.participation',
    'Set SPICE membership for a component and its shared units independently of plugin availability.',
    object({ ...sheet, partId: identity, included: { type: 'boolean' } }, [
      'schematicId',
      'partId',
      'included',
    ]),
  ),
];

const commandValidators = new Map(
  coreCommandDefinitions.map((item) => [item.id, compileCapabilitySchema(item.inputSchema)]),
);
const queryValidators = new Map(
  coreQueryDefinitions.map((item) => [item.id, compileCapabilitySchema(item.inputSchema)]),
);
function validateInput(
  validators: Map<string, (value: unknown) => CapabilityValidation>,
  id: string,
  input: unknown,
) {
  const validate = validators.get(id);
  if (!validate) throw new Error(`Unknown Core capability: ${id}.`);
  const value = input === undefined ? {} : input;
  const validation = validate(value);
  if (!validation.valid) throw new Error(`Invalid ${id} input: ${validation.error}.`);
  return value as Record<string, any>;
}

function withReconciledPCBPlacementRules(previous: Project | null, next: Project) {
  if (!previous?.pcb || previous.pcb.footprints === next.pcb?.footprints) return next;
  const padRules = getProjectPadPlacementRules(next);
  const componentRules = getProjectComponentRules(next);
  const retainedPadRules = reconcilePadPlacementRules(previous.pcb, next.pcb, padRules);
  const retainedComponentRules = reconcileComponentRulePads(previous.pcb, next.pcb, componentRules);
  let reconciled = next;
  if (retainedPadRules !== padRules)
    reconciled = setProjectPadPlacementRules(reconciled, retainedPadRules);
  if (retainedComponentRules !== componentRules)
    reconciled = setProjectComponentRules(reconciled, retainedComponentRules);
  return reconciled === next ? next : ownProject(reconciled, next);
}

function setSpiceMembers(project: Project, ids: string[], included: boolean) {
  const owners = tagComponents(projectSchematicSymbols(project).parts);
  const selected = new Set(
    ids.map((id) => {
      const owner = owners.get(id);
      if (!owner) throw new Error('Choose a current schematic component.');
      return owner.id;
    }),
  );
  const changed = new Set<string>();
  let next = project;
  for (const { circuit } of projectSchematicPages(project)) {
    const parts = circuit.parts.map((part) => {
      const owner = owners.get(part.id)!.id;
      if (!selected.has(owner) || participatesInSimulation(part) === included) return part;
      changed.add(owner);
      return { ...part, excludeFromSimulation: !included };
    });
    if (parts.some((part, i) => part !== circuit.parts[i]))
      next = replaceSchematic(next, { ...circuit, parts });
  }
  return { next, count: changed.size };
}

/** Framework-independent authoritative project state, transactions and Source.
 * The host owns file capabilities and asynchronous services; they can materialize
 * a still-current document without creating a second user undo transaction. */
export class ProjectCore {
  private project: Project | null = null;
  private netDeletion?: NetTarget & ReturnType<typeof prepareNetDeletion>;
  private source = '';
  private sourceDraft: string | null = null;
  private sourceError = '';
  private nativeEntryName: string | undefined;
  private revision = 0;
  private editingBlocked: string | null = null;
  private previous: Project[] = [];
  private following: Project[] = [];
  private reviewUndo = new WeakMap<ReviewPoint, Project[]>();
  private saveBaseline: {
    project: Project;
    source: string;
    recovery?: { entry: string | undefined; source: string };
  } | null = null;
  private listeners = new Set<(event: ProjectCoreEvent) => void>();
  private preparedModelCadGeometry = new Map<string, ModelCadShape>();
  private preparedModelCadCharacters = 0;
  private snapshot!: ProjectCoreSnapshot;
  private preparedPosition?: {
    candidate: Project;
    steps: ReturnType<typeof prepareProjectSource>;
  };

  constructor(
    initialProject: Project | null,
    private options: ProjectCoreOptions = {},
  ) {
    if (initialProject) {
      this.project = ownProject(initialProject);
      this.source = serializeProject(this.project);
      if (options.nativeEntryName) this.setNativeEntryName(options.nativeEntryName);
    }
    assertSourceDraft(options.draft ?? null);
    this.sourceDraft = options.draft === this.source ? null : (options.draft ?? null);
    this.refresh();
  }

  getSnapshot = (): ProjectCoreSnapshot => this.snapshot;

  /** Host-only proof admission; geometry is copied before it enters this Core's bounded registry. */
  acceptPreparedModelCadGeometry(object: ModelCadObject, shapeKey: string): void {
    this.requireEditing();
    validateModelCadObject(object);
    const shape = modelCadShape(object);
    const actualKey = modelCadGeometryKey(shape);
    if (typeof shapeKey !== 'string' || actualKey !== shapeKey)
      throw new Error('The prepared CAD geometry does not match this object.');
    if (!modelCadRequiresPreparation(object)) return;
    if (shapeKey.length > 256000)
      throw new Error('Prepared CAD geometry exceeds the native parameter limit.');
    if (this.preparedModelCadGeometry.has(shapeKey)) {
      this.preparedModelCadGeometry.delete(shapeKey);
      this.preparedModelCadCharacters -= shapeKey.length;
    }
    this.preparedModelCadGeometry.set(shapeKey, structuredClone(shape));
    this.preparedModelCadCharacters += shapeKey.length;
    while (this.preparedModelCadGeometry.size > 64 || this.preparedModelCadCharacters > 2000000) {
      const oldest = this.preparedModelCadGeometry.keys().next().value!;
      this.preparedModelCadGeometry.delete(oldest);
      this.preparedModelCadCharacters -= oldest.length;
    }
  }

  /** Independent advanced bodies whose exact shape is neither current nor host-prepared. */
  pendingModelCadGeometry(project: Project): ModelCadObject[] {
    const current = this.project && modelCadFromProject(this.project);
    const next = modelCadFromProject(project);
    if (!next || (next === current && isOwnedProjectNode(next))) return [];
    const known = new Set(current?.objects.map(modelCadGeometryKey));
    const pending: ModelCadObject[] = [];
    for (const body of next.objects) {
      if (!modelCadRequiresPreparation(body)) continue;
      const key = modelCadGeometryKey(body);
      if (known.has(key) || this.preparedModelCadGeometry.has(key)) continue;
      known.add(key);
      pending.push(structuredClone(body));
    }
    return pending;
  }

  private requirePreparedModelCadGeometry(project: Project): void {
    if (this.pendingModelCadGeometry(project).length)
      throw new Error('Prepare CAD geometry before applying this change.');
  }

  subscribe = (listener: (event: ProjectCoreEvent) => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  private refresh() {
    this.snapshot = Object.freeze({
      project: this.project,
      source: this.source,
      sourceDraft: this.sourceDraft,
      sourceError: this.sourceError,
      revision: this.revision,
      canUndo: !!this.previous.length && this.sourceDraft === null && this.editingBlocked === null,
      canRedo: !!this.following.length && this.sourceDraft === null && this.editingBlocked === null,
      undoDepth: this.previous.length,
      redoDepth: this.following.length,
      editingBlocked: this.editingBlocked,
    });
  }

  private publish(type: ProjectCoreEvent['type'], edit?: ProjectEdit) {
    this.netDeletion = undefined;
    this.preparedPosition = undefined;
    this.revision++;
    this.refresh();
    const event = Object.freeze({
      type,
      revision: this.revision,
      snapshot: this.snapshot,
      ...(edit && { edit: Object.freeze({ actor: edit.actor, command: edit.command }) }),
    });
    // Observers cannot turn an already committed transaction into a failed edit.
    for (const listener of [...this.listeners]) {
      try {
        listener(event);
      } catch {
        /* The adapter owns its observer errors. */
      }
    }
  }

  private requireProject(): Project {
    if (!this.project) throw new Error('Open a project before using this command.');
    return this.project;
  }

  private requireAppliedSource() {
    this.requireEditing();
    if (this.sourceDraft !== null)
      throw new Error('Apply the Source edits before changing the project.');
  }

  /** Lifecycle barriers protect the persisted close snapshot while asynchronous
   * cleanup runs. They are runtime state, never document content or undo edits. */
  setEditingBlocked(reason: string | null): void {
    if (reason !== null && (typeof reason !== 'string' || !reason.trim() || reason.length > 4096))
      throw new Error('Use a non-empty lifecycle reason of at most 4096 characters.');
    if (this.editingBlocked === reason) return;
    this.editingBlocked = reason;
    this.publish('core.availability');
  }

  private requireEditing(): void {
    if (this.editingBlocked !== null) throw new Error(this.editingBlocked);
  }

  load(project: Project | null, draft: string | null = null): void {
    this.requireEditing();
    const next = project ? ownProject(project, this.project) : null;
    const source = next ? serializeProject(next) : '';
    assertSourceDraft(draft);
    this.project = next;
    this.source = source;
    this.sourceDraft = draft === source ? null : draft;
    this.sourceError = '';
    this.previous = [];
    this.following = [];
    this.reviewUndo = new WeakMap();
    this.saveBaseline = null;
    this.preparedModelCadGeometry.clear();
    this.preparedModelCadCharacters = 0;
    this.publish('project.loaded');
  }

  /** Record an accepted open/save snapshot, including one admitted from recovery. */
  recordSaveBaseline(recovered?: Project): void {
    this.requireEditing();
    const current = this.requireProject();
    const project = recovered ? ownProject(recovered, current) : current;
    this.saveBaseline = {
      project,
      source: project === current ? this.source : serializeProject(project),
    };
  }

  getSaveBaselineSource(): string | null {
    return this.saveBaseline?.source ?? null;
  }

  getRecoverySaveBaselineSource(): string | null {
    const baseline = this.saveBaseline;
    if (!baseline) return null;
    const entry = this.nativeEntryName;
    if (baseline.recovery && baseline.recovery.entry === entry) return baseline.recovery.source;
    try {
      // serializeProject already embeds the validated native snapshot at its
      // default entry. Only that exact packet can reuse the canonical source.
      // Generated projects and Save as still need their destination bytes.
      const nativeFiles = projectNativeFilesSnapshot(baseline.project, entry);
      const source =
        baseline.project.nativeFiles && nativeFiles === projectNativeFilesSnapshot(baseline.project)
          ? baseline.source
          : serializeProject(ownProject({ ...baseline.project, nativeFiles }, baseline.project));
      baseline.recovery = { entry, source };
      return source;
    } catch {
      // Optional baseline export must not prevent recovery of the edited design.
      return null;
    }
  }

  clearSaveBaseline(): void {
    this.saveBaseline = null;
  }

  /** Restore an accepted snapshot, with the same geometry guarantees as undo. */
  revertToSaveBaseline(): void {
    this.requireEditing();
    const baseline = this.saveBaseline;
    if (!baseline) throw new Error('This project has no available save baseline.');
    const previous = this.requireProject();
    const changed = !sameProjectSource(previous, baseline.project);
    if (!changed && this.sourceDraft === null) return;
    if (changed) {
      this.rememberUndo(baseline.project);
      this.project = baseline.project;
      this.source = baseline.source;
    }
    this.sourceDraft = null;
    this.sourceError = '';
    this.publish('history.changed', changed ? { actor: 'human', command: 'project.revert' } : undefined);
  }

  private prepareAttachedCopper(previous: Project, next: Project): Project {
    const before = previous.pcb,
      after = next.pcb;
    let changed = false;
    assertImportedPCBCopperUnchanged(before, after, () => {
      changed = true;
    });
    if (!before || !after || (!changed && !hasNativePCBTeardrops(before))) return next;
    const rules = pcbFillRuleContext(next),
      oldRules = pcbFillRuleContext(previous);
    if (!changed && !pcbFillRuleInputsChanged(before, after, oldRules, rules)) return next;
    const pcb = refreshTeardropAttachments(before, after, rules, oldRules);
    return pcb === after ? next : ownProject({ ...next, pcb }, next);
  }

  private prepareCommit(next: Project, origin: CommitOrigin): Project {
    this.requireEditing();
    next = ownProject(next, this.project);
    const previous = this.project;
    // Only a solved fill or an exact teardrop preparation may replace fixed
    // native copper. Further changes made by preparation still hit the barrier.
    const teardropEdit =
      origin === 'edit' &&
      isPCBTeardropEdit(previous?.pcb, next.pcb, () => pcbFillRuleContext(next));
    const copperBasis = origin === 'refill' || teardropEdit ? next.pcb : previous?.pcb;
    if (
      (origin === 'edit' || origin === 'net-delete') &&
      previous?.schematic.id === next.schematic.id &&
      (previous.schematic.parts !== next.schematic.parts || previous.nativeFiles !== next.nativeFiles)
    ) {
      const rules = getProjectComponentRules(next);
      const reconciled = reconcileComponentRuleParts(previous, next, rules);
      if (reconciled !== rules) next = ownProject(setProjectComponentRules(next, reconciled), next);
    }
    if (
      (origin === 'edit' || origin === 'sheet-structure' || origin === 'net-delete') &&
      previous?.schematic.id === next.schematic.id &&
      (previous.schematic.parts !== next.schematic.parts || previous.nativeFiles !== next.nativeFiles)
    ) {
      const tags = projectComponentTags(next.nativeFiles);
      const reconciled = reconcileComponentTags(
        projectSchematicSymbols(previous).parts,
        projectSchematicSymbols(next).parts,
        tags,
      );
      if (reconciled !== tags) next = ownProject(setProjectComponentTags(next, reconciled), next);
    }
    serializeProject(next);
    if (origin !== 'history') {
      const retainPCB = origin === 'refill' || origin === 'sheet-structure' || origin === 'net-delete';
      const prepared = this.options.prepare?.(next, this.project, retainPCB) ?? next;
      if (origin === 'net-delete' && prepared !== next && !sameProjectSource(prepared, next))
        throw new Error('The board changed during synchronization. Review the net again.');
      next = ownProject(prepared, next);
      if (origin === 'edit') next = withReconciledPCBPlacementRules(previous, next);
      serializeProject(next);
    }
    if (origin !== 'source' && origin !== 'history') {
      if (
        teardropEdit &&
        (next.pcb !== copperBasis ||
          !isPCBTeardropEdit(previous?.pcb, next.pcb, () => pcbFillRuleContext(next)))
      )
        throw new Error('The board or its rules changed. Reopen Teardrops and try again.');
      if (origin === 'edit' && previous && !teardropEdit)
        next = this.prepareAttachedCopper(previous, next);
      else assertImportedPCBCopperUnchanged(copperBasis, next.pcb);
      assertPCBGroupLockEdits(this.project?.pcb, next.pcb);
      assertNativePCBArtworkUnchanged(this.project, next, projectSchematicSymbols);
    }
    return next;
  }

  private previewNetDeletion({ side, name }: NetTarget) {
    this.requireEditing();
    this.requireAppliedSource();
    if (this.netDeletion?.side === side && this.netDeletion.name === name) return this.netDeletion;
    const basis = this.requireProject();
    const plan = prepareNetDeletion(basis, { side, name });
    let project = ownProject(plan.project, basis);
    if (basis.pcb && project.pcb && basis.pcb !== project.pcb) {
      const pcb = refreshPCBFill(
        basis.pcb, project.pcb, true, pcbFillRuleContext(project), pcbFillRuleContext(basis),
      );
      if (pcb !== project.pcb) project = ownProject({ ...project, pcb }, project);
    }
    serializeProject(project);
    this.netDeletion = { side, name, project, summary: plan.summary };
    return this.netDeletion;
  }

  private commit(
    next: Project,
    edit: ProjectEdit,
    origin: CommitOrigin = 'edit',
  ): boolean {
    next = this.prepareCommit(next, origin);
    // Ordinary geometry edits refresh accepted copper in the same transaction.
    // Free footprint positioning, native Source and history restores retain their contours.
    if (origin === 'edit' && this.project?.pcb && next.pcb) {
      const pcb = refreshPCBFill(
        this.project.pcb,
        next.pcb,
        true,
        pcbFillRuleContext(next),
        pcbFillRuleContext(this.project),
      );
      if (pcb !== next.pcb) next = ownProject({ ...next, pcb }, next);
    }
    return this.publishCommit(next, edit, origin === 'source');
  }

  private releaseCurrentSources(next: Project): void {
    const current = this.requireProject();
    releaseProjectSourceText(current);
    releaseNativeSourceText(current, next);
  }

  private rememberUndo(next: Project): void {
    if (this.project) {
      this.releaseCurrentSources(next);
      this.previous = [...this.previous.slice(-59), this.project];
    }
    this.following = [];
  }

  private publishCommit(
    next: Project,
    edit: ProjectEdit,
    applyDraft = false,
  ): boolean {
    this.requirePreparedModelCadGeometry(next);
    const changed = !this.project || !sameProjectSource(this.project, next);
    if (!changed && !applyDraft) return true;
    if (changed) {
      const source = serializeProject(next);
      this.rememberUndo(next);
      this.project = next;
      this.source = source;
    }
    if (applyDraft) {
      this.sourceDraft = null;
      this.sourceError = '';
    }
    this.publish(applyDraft ? 'source.applied' : 'project.changed', changed ? edit : undefined);
    return true;
  }

  /** Internal editor adapter. Externally use project.replace with canonical JSON. */
  commitProject(next: Project, edit: ProjectEdit = { actor: 'human', command: 'project.edit' }): boolean {
    this.requireAppliedSource();
    next = ownProject(next, this.project);
    if (
      this.project &&
      (next.name ?? next.schematic.title) !== (this.project.name ?? this.project.schematic.title)
    )
      next = withNativeProjectName(next);
    return this.commit(next, edit);
  }

  /** A validated history restore retains the exact native bytes and saved copper. */
  commitHistoryRestore(next: Project, actor: CapabilityActor = 'human'): boolean {
    this.requireAppliedSource();
    return this.commit(next, { actor, command: 'versions.restore' }, 'history');
  }

  replaceSchematic(
    next: Circuit,
    nativeFiles?: Project['nativeFiles'],
    edit: ProjectEdit = { actor: 'human', command: 'schematic.edit' },
  ): boolean {
    return this.commit(this.schematicReplacement(next, nativeFiles), edit);
  }

  /** An editor may paint an exact motion preview while native validation is
   * progressing. Each invocation completes a real serializer phase. The final
   * step uses the ordinary commit, including synchronization and copper checks. */
  prepareSchematicMotion(next: Circuit): () => boolean {
    const basis = this.snapshot;
    const replacement = ownProject(this.schematicReplacement(next), this.project);
    const steps = prepareProjectSource(replacement);
    let finished = false;
    return () => {
      if (finished) throw new Error('This schematic move has already finished.');
      try {
        this.requireAppliedSource();
        if (basis !== this.snapshot)
          throw new Error('The project changed during the schematic move. Try again.');
        if (!steps.next().done) return false;
        finished = true;
        return this.commit(replacement, { actor: 'human', command: 'schematic.move' });
      } catch (error) {
        finished = true;
        throw error;
      }
    };
  }

  private schematicReplacement(next: Circuit, nativeFiles?: Project['nativeFiles']): Project {
    this.requireAppliedSource();
    const latest = this.project;
    if (!latest) return createProject(next);
    let replacement = replaceSchematic(nativeFiles ? { ...latest, nativeFiles } : latest, next);
    if (latest.pcb) {
      const oldSheet = findSchematic(latest, next.id)!;
      const currentBlocks = new Set(schematicSheetBlocks(next).map(({ id }) => id));
      const removedSheet = schematicSheetBlocks(oldSheet).some(({ id }) => !currentBlocks.has(id));
      // A child file edit can change the packages of every instance.
      const acrossSheets = removedSheet || next.id !== latest.schematic.id;
      const was = acrossSheets ? projectSchematicSymbols(latest).parts : oldSheet.parts;
      const now = acrossSheets ? projectSchematicSymbols(replacement).parts : next.parts;
      const oldParts = new Map(was.map((part) => [part.id, part]));
      const nextParts = new Map(now.map((part) => [part.id, part]));
      let survivors: Circuit['parts'] | undefined;
      const footprints = latest.pcb.footprints.flatMap((footprint) => {
        if (!footprint.symbolId) return [footprint];
        const old = oldParts.get(footprint.symbolId);
        if (!old) return [footprint];
        const part =
          nextParts.get(footprint.symbolId) ??
          (survivors ??= projectSchematicSymbols(replacement).parts).find(
            (part) => part.ref === old.ref && part.libId === old.libId,
          );
        if (!part) return [];
        if (val(child(part.raw ?? [], 'on_board')) === 'no') return [];
        if (Object.hasOwn(partFields(part), 'Footprint') && !partFields(part).Footprint.trim())
          return [];
        return part.id === footprint.symbolId ? [footprint] : [{ ...footprint, symbolId: part.id }];
      });
      const board =
        footprints.length === latest.pcb.footprints.length &&
        footprints.every((footprint, index) => footprint === latest.pcb!.footprints[index])
          ? latest.pcb
          : { ...latest.pcb, footprints };
      replacement = {
        ...replacement,
        pcb: invalidatePCBFill(latest.pcb, board),
      };
    }
    return replacement;
  }

  replaceBoard(
    board: PCB,
    nativeFiles?: Project['nativeFiles'],
    origin: 'edit' | 'footprint-position' = 'edit',
    edit: ProjectEdit = { actor: 'human', command: 'layout.edit' },
  ): boolean {
    this.requireAppliedSource();
    const latest = this.requireProject();
    const project = nativeFiles ? { ...latest, nativeFiles } : latest;
    // Moving a terminal can displace an attached flare. This case needs
    // ordinary copper refresh even during otherwise free positioning.
    if (origin === 'footprint-position' && latest.pcb && hasNativePCBTeardrops(latest.pcb))
      origin = 'edit';
    return this.commit(this.projectWithBoard(project, board), edit, origin);
  }

  /** Idle work on one settled, immutable pose. The editor can drop this at
   * any step. Only replaceBoardWithFill can take over and publish it. */
  prepareFootprintPosition(board: PCB, signal: AbortSignal) {
    signal.throwIfAborted();
    this.requireAppliedSource();
    const latest = this.requireProject();
    this.preparedPosition = undefined;
    if (
      !latest.pcb ||
      board === latest.pcb ||
      !isOwnedPCB(board) ||
      hasNativePCBTeardrops(latest.pcb)
    )
      return;
    const candidate = ownProject(this.projectWithBoard(latest, board), latest);
    if (candidate.pcb !== board) return;
    const entry = { candidate, steps: prepareProjectSource(candidate) };
    this.preparedPosition = entry;
    const discard = () => {
      if (this.preparedPosition === entry) this.preparedPosition = undefined;
    };
    signal.addEventListener('abort', discard, { once: true });
    return () => {
      if (this.preparedPosition !== entry) return true;
      try {
        return entry.steps.next().done === true;
      } catch (error) {
        discard();
        throw error;
      }
    };
  }

  /** Begin an editor transaction without publishing an intermediate board.
   * Free positioning retains all accepted contours. Native validation and
   * serialization can still occupy several frames on a compact board. */
  replaceBoardWithFill(
    board: PCB,
    nativeFiles: Project['nativeFiles'] | undefined,
    origin: 'edit' | 'footprint-position' | undefined,
    signal: AbortSignal,
    edit: ProjectEdit = { actor: 'human', command: 'layout.edit' },
  ): boolean | Promise<boolean> {
    signal.throwIfAborted();
    this.requireAppliedSource();
    const latest = this.requireProject();
    const prepared = this.preparedPosition;
    this.preparedPosition = undefined;
    if (!this.options.calculateCopper || !latest.pcb)
      return this.replaceBoard(board, nativeFiles, origin, edit);
    if (origin === 'footprint-position' && hasNativePCBTeardrops(latest.pcb)) origin = 'edit';
    const position =
      origin === 'footprint-position' &&
      prepared?.candidate.pcb === board &&
      (nativeFiles === undefined || nativeFiles === latest.nativeFiles)
        ? prepared
        : undefined;
    const project = nativeFiles ? { ...latest, nativeFiles } : latest;
    const candidate =
      position?.candidate ?? ownProject(this.projectWithBoard(project, board), latest);
    if (origin === 'footprint-position') {
      const publish = () => this.commit(candidate, edit, origin);
      return this.withBoardSource(
        candidate,
        signal,
        publish,
        candidate.pcb ?? undefined,
        position?.steps,
      );
    }
    const prepare = () => {
      const next = this.prepareCommit(candidate, 'edit');
      const plan = planPCBFillRefresh(
        latest.pcb!,
        next.pcb!,
        pcbFillRuleContext(next),
        pcbFillRuleContext(latest),
      );
      const accept = (pcb: PCB) => {
        const final = pcb === next.pcb ? next : ownProject({ ...next, pcb }, next);
        const publish = () => this.publishCommit(final, edit);
        return final === next ? publish() : this.withBoardSource(final, signal, publish);
      };
      return 'board' in plan ? this.withCalculatedCopper(plan, signal, accept) : accept(plan);
    };
    // An explicit fill can replace a large contour without changing any
    // input geometry. Yield during its serialization just as for a refresh.
    const before = latest.pcb;
    const next = candidate.pcb;
    const hasFill = (zone: PCB['zones'][number]) => zone.filledPolygons !== undefined;
    const newFill = (zones?: PCB['zones'], old?: PCB['zones']) =>
      zones !== old &&
      zones?.some((zone, i) => hasFill(zone) && zone.filledPolygons !== old?.[i]?.filledPolygons);
    return candidate.schematic === latest.schematic &&
      candidate.nativeFiles === latest.nativeFiles &&
      next &&
      (newFill(next.zones, before.zones) ||
        (next.footprints !== before.footprints &&
          next.footprints.some((fp, i) => newFill(fp.zones, before.footprints[i]?.zones))) ||
        ((before.zones.some(hasFill) || before.footprints.some((f) => f.zones?.some(hasFill))) &&
          pcbFillInputsChanged(before, next)))
      ? this.withBoardSource(candidate, signal, prepare)
      : prepare();
  }

  private withBoardSource(
    candidate: Project,
    signal: AbortSignal,
    accept: () => boolean | Promise<boolean>,
    positioning?: PCB,
    steps = prepareProjectSource(candidate),
  ) {
    const schedule = this.options.scheduleBoardSource;
    if (!schedule) return accept();
    return this.whileBoardCurrent(
      signal,
      (current) =>
        schedule(
          () => {
            current.throwIfAborted();
            return steps.next().done === true;
          },
          current,
          positioning,
        ),
      accept,
    );
  }

  private async whileBoardCurrent<T>(
    signal: AbortSignal,
    prepare: (signal: AbortSignal) => Promise<T>,
    accept: (result: T) => boolean | Promise<boolean>,
  ): Promise<boolean> {
    signal.throwIfAborted();
    this.requireAppliedSource();
    const basis = this.snapshot;
    const changed = new AbortController();
    const stop = this.subscribe(() =>
      changed.abort(new Error('The project changed while preparing the Layout edit. Try again.')),
    );
    const current = AbortSignal.any([signal, changed.signal]);
    let result: T;
    try {
      result = await prepare(current);
      current.throwIfAborted();
      this.requireAppliedSource();
      if (basis.revision !== this.revision || basis.project !== this.project)
        throw new Error('The board changed while preparing the Layout edit. Try again.');
    } finally {
      stop();
    }
    return accept(result);
  }

  private withCalculatedCopper(
    plan: PCBFillPlan,
    signal: AbortSignal,
    accept: (board: PCB) => boolean | Promise<boolean>,
  ) {
    // Only a private copy of the write set leaves the transaction. The
    // immutable geometry is independent of the caller's gesture objects.
    const basis = this.snapshot;
    const request: PCBFillPlan = {
      ...plan,
      board: ownProjectData(plan.board, this.project?.pcb ?? undefined, MAX_NATIVE_PCB_NODES),
      rules: plan.rules && { ...plan.rules },
      targets: plan.targets && new Set(plan.targets),
      affectedLayers: plan.affectedLayers && new Set(plan.affectedLayers),
    };
    return this.whileBoardCurrent(
      signal,
      (current) => this.options.calculateCopper!(request, current),
      (result) => {
        const board = ownProjectData(
          applyPCBFillContours(plan, result),
          request.board,
          MAX_NATIVE_PCB_NODES,
        );
        try {
          this.options.prepareCopperDisplay?.(board, result);
        } catch {
          // Optional drawings cannot fail a transaction or replace its geometry.
        }
        signal.throwIfAborted();
        if (this.snapshot !== basis)
          throw new Error('The board changed while copper was calculated. Try again.');
        return accept(board);
      },
    );
  }

  private projectWithBoard(latest: Project, board: PCB): Project {
    if (latest.pcb) assertPCBLockedEdits(latest.pcb, board);
    // The current document recursively owns this immutable footprint array.
    // Copper-only previews cannot change assignments through the same array;
    // the complete candidate still passes the normal commit validation.
    if (latest.pcb && board.footprints === latest.pcb.footprints) return { ...latest, pcb: board };
    const assignments = new Map<string, string>();
    const parts = new Map(projectSchematicSymbols(latest).parts.map((part) => [part.id, part]));
    const removed = new Map(latest.pcb?.footprints.map((fp) => [fp.id, fp]));
    for (const footprint of board.footprints) {
      const old = removed.get(footprint.id);
      removed.delete(footprint.id);
      if (!old || old.libraryId !== footprint.libraryId) {
        const part = parts.get(footprint.symbolId ?? '');
        if (part) assignments.set(part.ref, footprint.libraryId);
      }
    }
    for (const footprint of removed.values()) {
      const part = parts.get(footprint.symbolId ?? '');
      if (part) assignments.set(part.ref, '');
    }
    let updated = latest;
    if (assignments.size) {
      for (const { circuit } of projectSchematicPages(latest)) {
        if (!circuit.parts.some((part) => assignments.has(part.ref))) continue;
        updated = replaceSchematic(updated, {
          ...circuit,
          parts: circuit.parts.map((part) =>
            assignments.has(part.ref)
              ? { ...part, fields: { ...partFields(part), Footprint: assignments.get(part.ref)! } }
              : part,
          ),
        });
      }
    }
    return withModelCadBoard(updated, board);
  }

  updateSource(draft: string | null): void {
    this.requireEditing();
    assertSourceDraft(draft);
    if (draft === this.source) draft = null;
    if (this.sourceDraft === draft && !this.sourceError) return;
    this.sourceDraft = draft;
    this.sourceError = '';
    this.publish('source.changed');
  }

  /** Source presents the native file set with pending file text overlaid. */
  getNativeFiles(): KiCadProjectFiles {
    if (this.sourceDraft !== null) {
      try {
        const draft = JSON.parse(this.sourceDraft);
        const edits = nativeSourceEdits(draft);
        if (edits)
          return applyNativeSourceEdits(
            projectNativeFiles(this.requireProject(), this.nativeEntryName),
            edits,
          );
        if (draft && typeof draft.entry === 'string' && Array.isArray(draft.files)) {
          // Source text may be invalid (including encoding/NUL errors) until
          // Apply. Check only the envelope here so typing stays visible.
          if (
            !draft.files.every(
              (file: unknown) =>
                file &&
                typeof file === 'object' &&
                typeof (file as { source?: unknown }).source === 'string',
            )
          )
            throw new Error('Invalid Source file envelope.');
          validateKiCadProjectFiles({
            ...draft,
            files: draft.files.map(
              (file: { name: string; source: string; encoding?: 'latin1' }) => ({
                ...file,
                source: '',
              }),
            ),
          });
          return draft;
        }
      } catch {
        // An invalid old recovery draft remains protected by the Source barrier.
      }
    }
    return projectNativeFiles(this.requireProject(), this.nativeEntryName);
  }

  /** The native destination is presentation/host state and survives document undo. */
  setNativeEntryName(name: string): void {
    projectNativeFiles(this.requireProject(), name);
    if (name !== this.nativeEntryName && this.saveBaseline) delete this.saveBaseline.recovery;
    this.nativeEntryName = name;
  }

  updateNativeSource(name: string, source: string): void {
    this.requireEditing();
    const current = this.getNativeFiles();
    const file = current.files.find((record) => record.name === name);
    if (!file) throw new Error('This file is no longer in the project.');
    assertNativeSourceEdit(name, source, file.encoding);
    const next = {
      ...current,
      files: current.files.map((file) => (file.name === name ? { ...file, source } : file)),
    };
    const baseline = projectNativeFiles(this.requireProject(), this.nativeEntryName);
    const baseFiles = new Map(baseline.files.map((file) => [file.name, file]));
    const sameFiles =
      next.entry === baseline.entry &&
      next.files.length === baseline.files.length &&
      next.files.every((file) => {
        const base = baseFiles.get(file.name);
        return base && base.encoding === file.encoding;
      });
    if (!sameFiles) {
      this.updateSource(JSON.stringify(next));
      return;
    }
    const edits = next.files
      .filter((file) => file.source !== baseFiles.get(file.name)!.source)
      .map(({ name, source }) => ({ name, source }));
    this.updateSource(edits.length ? JSON.stringify({ edits }) : null);
  }

  discardSource(): void {
    this.updateSource(null);
  }

  /** Validate pending Source without changing the document, draft, error or history. */
  previewSource(): Project | null {
    if (this.sourceDraft === null) return this.project;
    const draft = JSON.parse(this.sourceDraft);
    const previous = this.requireProject();
    const edits = nativeSourceEdits(draft);
    if (edits)
      return projectWithNativeFiles(
        previous,
        applyNativeSourceEdits(projectNativeFiles(previous, this.nativeEntryName), edits),
      );
    const native = draft && typeof draft.entry === 'string' && Array.isArray(draft.files);
    if (!native) return parseProject(this.sourceDraft);
    const candidate = projectWithNativeFiles(previous, draft);
    const before = projectNativeFiles(previous, this.nativeEntryName).files.find(file => file.encoding === 'fcstd');
    const after = candidate.nativeFiles?.files.find(file => file.encoding === 'fcstd');
    if (before?.name !== after?.name || before?.source !== after?.source)
      throw new Error('Edit the FreeCAD document in Assembly.');
    return candidate;
  }

  applySource(actor: CapabilityActor = 'human'): Project | null {
    this.requireEditing();
    if (this.sourceDraft === null) return this.project;
    try {
      this.commit(this.previewSource()!, { actor, command: 'source.apply' }, 'source');
      return this.project;
    } catch (error) {
      const message = (error as Error).message;
      if (this.sourceError !== message) {
        this.sourceError = message;
        this.publish('source.error');
      }
      return null;
    }
  }

  /** Keep only accepted project references, never the serialized Source or redo stack. */
  captureReviewPoint(): ReviewPoint {
    const point = Object.freeze({ project: this.requireProject() });
    this.reviewUndo.set(point, this.previous.slice());
    return point;
  }

  rewindReview(point: ReviewPoint, revision: number): void {
    this.requireAppliedSource();
    const previous = this.reviewUndo.get(point);
    if (!previous || revision !== this.revision)
      throw new Error('The project changed. Select the review point again.');
    const source = serializeProject(point.project);
    this.releaseCurrentSources(point.project);
    this.previous = previous.slice();
    this.following = [];
    this.project = point.project;
    this.source = source;
    // Truncation moves history itself. There is no new edit to record.
    this.publish('history.changed');
  }

  private stepHistory(from: Project[], to: Project[], edit: ProjectEdit): boolean {
    this.requireAppliedSource();
    if (!this.project || !from.length) return false;
    this.releaseCurrentSources(from[from.length - 1]);
    to.push(this.project);
    this.project = from.pop()!;
    this.source = serializeProject(this.project);
    this.publish('history.changed', edit);
    return true;
  }

  undo(actor: CapabilityActor = 'human'): boolean {
    return this.stepHistory(this.previous, this.following, { actor, command: 'history.undo' });
  }

  redo(actor: CapabilityActor = 'human'): boolean {
    return this.stepHistory(this.following, this.previous, { actor, command: 'history.redo' });
  }

  materialize(basis: Project, next: Project): boolean {
    if (this.editingBlocked !== null) return false;
    if (this.project !== basis || this.sourceDraft !== null) return false;
    next = ownProject(next, basis);
    next = withReconciledPCBPlacementRules(basis, next);
    serializeProject(next);
    next = this.prepareAttachedCopper(basis, next);
    assertPCBGroupLockEdits(basis.pcb, next.pcb);
    assertNativePCBArtworkUnchanged(basis, next, projectSchematicSymbols);
    if (basis.pcb && next.pcb) {
      const pcb = refreshPCBFill(
        basis.pcb,
        next.pcb,
        true,
        pcbFillRuleContext(next),
        pcbFillRuleContext(basis),
      );
      if (pcb !== next.pcb) next = ownProject({ ...next, pcb }, next);
    }
    this.requirePreparedModelCadGeometry(next);
    if (sameProjectSource(basis, next)) return true;
    this.project = next;
    this.source = serializeProject(next);
    this.publish('project.materialized');
    return true;
  }

  private async checkRules(id: string, args: Record<string, any>, signal?: AbortSignal) {
    this.requireEditing();
    if (this.sourceDraft !== null)
      throw new Error('Apply the Source edits before running rule checks.');
    signal?.throwIfAborted();
    const project = this.requireProject();
    const revision = this.revision;
    const ready = () => {
      signal?.throwIfAborted();
      this.requireEditing();
      if (this.project !== project || this.revision !== revision || this.sourceDraft !== null)
        throw new Error('The project changed during rule checks. Run the checks again.');
    };
    if (id === 'schematic.erc') {
      const schematic = findSchematic(project, args.schematicId);
      if (!schematic) throw new Error('This schematic file is no longer in the project.');
      const { runSchematicERC } = await import('../lib/schematic/erc');
      ready();
      return {
        ...runSchematicERC(project.schematic, args.settings?.severities, projectSchematicPages(project)),
        revision: String(revision),
        schematicId: schematic.id,
      };
    }
    if (!project.pcb || project.pcb.id !== args.boardId)
      throw new Error('This PCB layout is no longer in the project.');
    const check = this.options.checkPCB ?? (await import('../lib/pcb/checks/rule-check')).checkPCBGeometry;
    ready();
    const settings = resolvePCBDesignRules(
      args.settings,
      projectPCBDesignRules(project.nativeFiles),
    );
    const placement = settings.scopes.includes('placement');
    const changed = new AbortController();
    const stop = this.subscribe(() =>
      changed.abort(new Error('The project changed during rule checks. Run the checks again.')),
    );
    try {
      const result = await check(
        {
          board: project.pcb,
          settings,
          schematic: { parts: projectSchematicSymbols(project).parts },
          clearance: settings.scopes.includes('clearance') ? pcbDRCRuleContext(project) : undefined,
          componentRules: placement ? getProjectComponentRules(project) : undefined,
          padRules: placement ? getProjectPadPlacementRules(project) : undefined,
        },
        signal ? AbortSignal.any([signal, changed.signal]) : changed.signal,
      );
      ready();
      return { ...result, revision: String(revision), boardId: project.pcb.id, settings };
    } finally {
      stop();
    }
  }

  private buildModelCadCommand(id: string, input: Record<string, any>) {
    const args = structuredClone(input);
    const project = this.requireProject();
    if (!project.pcb || project.pcb.id !== args.boardId)
      throw new Error('This PCB layout is no longer in the project.');
    let objects = modelCadFromProject(project)?.objects ?? [];
    let changed: ModelCadObject | undefined;
    let inserted: ModelCadObject[] | undefined;
    if (
      id === 'modelCad.add' ||
      id === 'modelCad.sketch.extrude' ||
      id === 'modelCad.machine' ||
      id === 'modelCad.update'
    ) {
      const updating = id === 'modelCad.update' || (id === 'modelCad.machine' && args.mode === 'update');
      if (updating) {
        const objectId = id === 'modelCad.machine' ? args.part.id : args.object.id;
        const current = objects.find((body) => body.id === objectId);
        if (!current) throw new Error('This CAD object is no longer in the project.');
        changed = id === 'modelCad.machine'
          ? updateMachinedSolid(current, args.part)
          : validateModelCadObject(args.object);
        objects = objects.map((body) => (body.id === changed!.id ? changed! : body));
      } else {
        changed =
          id === 'modelCad.machine'
            ? machineModelCadSolid(args.part)
            : id === 'modelCad.sketch.extrude'
              ? extrudeModelCadSketch(args.sketch)
              : validateModelCadObject(args.object);
        if (objects.some((body) => body.id.toLowerCase() === changed!.id.toLowerCase()))
          throw new Error('This CAD object identity already exists.');
        objects = [...objects, changed];
      }
    } else if (id === 'modelCad.boolean') {
      const target = objects.find((body) => body.id === args.targetId),
        tool = objects.find((body) => body.id === args.toolId);
      if (!target || !tool) throw new Error('A Boolean operand is no longer in the project.');
      args.resultId ??= uid();
      if (objects.some((body) => body.id.toLowerCase() === args.resultId.toLowerCase()))
        throw new Error('The Boolean result needs a fresh object identity.');
      changed = newModelCadBooleanObject(target, tool, args.operation, args.resultId);
      objects = objects.flatMap((body) =>
        body.id === target.id ? [changed!] : body.id === tool.id ? [] : [body],
      );
    } else {
      if (args.ids.some((selected: string) => !objects.some((body) => body.id === selected)))
        throw new Error('A selected CAD object is no longer in the project.');
      const selected = new Set<string>(args.ids);
      if (id === 'modelCad.remove') objects = objects.filter((body) => !selected.has(body.id));
      else {
        inserted = objects
          .filter((body) => selected.has(body.id))
          .map(({ footprintId, ...body }) => ({
            ...structuredClone(body),
            id: uid(),
            name: `${body.name.slice(0, 75)} copy`,
            position: {
              x: body.position.x + args.offset.x,
              y: body.position.y + args.offset.y,
              z: body.position.z + args.offset.z,
            },
          }));
        objects = [...objects, ...inserted];
      }
    }
    const next = withModelCad(project, objects.length ? { version: 1, objects } : null);
    serializeProject(next);
    return { project: next, input: args, object: changed, objects: inserted };
  }

  /** Host preflight only: no publication, proof admission, undo entry or caller-owned containers. */
  previewModelCadCommand(
    id: string,
    input?: unknown,
  ): { project: Project; input: Record<string, any> } {
    this.requireAppliedSource();
    if (!id.startsWith('modelCad.')) throw new Error('Preview a Model CAD command.');
    const args = validateInput(commandValidators, id, input);
    const preview = this.buildModelCadCommand(id, args);
    return { project: structuredClone(preview.project), input: structuredClone(preview.input) };
  }

  query(id: string, input?: unknown, options: { signal?: AbortSignal } = {}): unknown {
    const args = validateInput(queryValidators, id, input);
    if (id === 'schematic.erc' || id === 'layout.drc')
      return this.checkRules(id, args, options.signal);
    const metadata = {
      revision: String(this.revision),
      editingBlocked: this.editingBlocked,
      sourceDraft: this.sourceDraft,
      sourceError: this.sourceError,
      canUndo: this.snapshot.canUndo,
      canRedo: this.snapshot.canRedo,
      undoDepth: this.previous.length,
      redoDepth: this.following.length,
    };
    if (id === 'project.snapshot')
      return { ...metadata, project: this.project ? JSON.parse(this.source) : null };
    if (id === 'project.get') return this.project ? JSON.parse(this.source) : null;
    if (id === 'project.source') return this.source;
    if (id === 'source.get')
      return { source: this.source, sourceDraft: this.sourceDraft, sourceError: this.sourceError };
    if (id === 'source.files') return this.getNativeFiles();
    if (id === 'history.get')
      return {
        canUndo: this.snapshot.canUndo,
        canRedo: this.snapshot.canRedo,
        undoDepth: this.previous.length,
        redoDepth: this.following.length,
      };
    if (id === 'core.state')
      return { ...metadata, hasProject: !!this.project, sourcePending: this.sourceDraft !== null };
    const project = this.requireProject();
    if (id === 'project.net.delete.preview') {
      options.signal?.throwIfAborted();
      return { ...this.previewNetDeletion(args as NetTarget).summary };
    }
    if (id === 'part.tags.get')
      return {
        tags: componentTagState(
          projectSchematicSymbols(project).parts,
          simulationTags(
            projectSchematicSymbols(project).parts,
            projectComponentTags(project.nativeFiles),
          ),
          args.partId,
        ),
      };
    if (id === 'part.rules.get') {
      const state = componentRuleState(
        project,
        getProjectComponentRules(project),
        args.fileId,
        args.partId,
      );
      const unavailableReason =
        this.editingBlocked ??
        (this.sourceDraft !== null
          ? 'Apply the Source edits before changing component rules.'
          : null);
      return unavailableReason ? { ...state, editable: false, unavailableReason } : state;
    }
    if (id === 'pad.rules.get') {
      const state = padPlacementRuleState(
        project,
        getProjectPadPlacementRules(project),
        args.padId,
      );
      const unavailableReason =
        this.editingBlocked ??
        (this.sourceDraft !== null ? 'Apply the Source edits before changing pad rules.' : null);
      return unavailableReason ? { ...state, editable: false, unavailableReason } : state;
    }
    if (id === 'pad.rules.list') {
      const board = project.pcb;
      if (!board) throw new Error('This project has no PCB layout.');
      const { rules } = getProjectPadPlacementRules(project);
      const offset = args.offset ?? 0;
      const end = offset + (args.limit ?? DEFAULT_PAD_RULE_PAGE_SIZE);
      return {
        boardId: board.id,
        total: rules.length,
        offset,
        rules: describePadPlacementRules(
          board,
          rules.slice(offset, end),
          projectSchematicSymbols(project),
        ),
        ...(end < rules.length ? { nextOffset: end } : {}),
      };
    }
    if (id === 'modelCad.get' || id === 'modelCad.machining') {
      if (!project.pcb || project.pcb.id !== args.boardId)
        throw new Error('This PCB layout is no longer in the project.');
      const modelCad = modelCadFromProject(project);
      if (id === 'modelCad.machining') {
        const body = modelCad?.objects.find((item) => item.id === args.objectId);
        if (!body) throw new Error('This CAD object is no longer in the project.');
        const part = modelCadMachining(body);
        if (!part) throw new Error('This solid cannot be edited as stock and cutters.');
        return { boardId: project.pcb.id, part };
      }
      return { boardId: project.pcb.id, modelCad: structuredClone(modelCad) };
    }
    if (id.startsWith('layout.')) {
      if (id === 'layout.placement.preview') this.requireAppliedSource();
      const result = queryLayout(project.pcb, id, args);
      return id === 'layout.get' ? { ...result, project: JSON.parse(this.source) } : result;
    }
    if (id === 'schematic.list')
      return projectSchematicPages(project).map(({ circuit, name, parentId, blockId }) => ({
        id: circuit.id,
        name,
        primary: !parentId,
        ...(parentId ? { parentId, blockId } : {}),
      }));
    const schematic = findSchematic(project, args.schematicId);
    if (!schematic) throw new Error('This schematic file is no longer in the project.');
    if (id === 'schematic.drafting')
      return {
        ...schematicDrafting(schematic),
        revision: String(this.revision),
        sourcePending: this.sourceDraft !== null,
        editingBlocked: this.editingBlocked,
      };
    if (id === 'schematic.symbol.get')
      return {
        schematicId: schematic.id,
        partId: args.partId,
        ...readSymbolDrawing(schematic, args.partId),
      };
    return JSON.parse(this.source);
  }

  execute(
    id: string,
    input?: unknown,
    options: { expectedRevision?: number | string; signal?: AbortSignal; actor?: CapabilityActor } = {},
  ): unknown {
    options.signal?.throwIfAborted();
    const edit = { actor: options.actor ?? 'human', command: id };
    this.requireEditing();
    const args = validateInput(commandValidators, id, input);
    if (
      options.expectedRevision !== undefined &&
      String(options.expectedRevision) !== String(this.revision)
    )
      throw new Error(
        'The project changed since this command was prepared. Query the current project and try again.',
      );
    if (id === 'source.update') {
      this.updateSource(args.draft);
      return this.query('source.get');
    }
    if (id === 'source.updateFile') {
      this.updateNativeSource(args.name, args.source);
      return this.query('source.files');
    }
    if (id === 'source.discard') {
      this.discardSource();
      return this.query('source.get');
    }
    if (id === 'source.apply') {
      if (!this.applySource(edit.actor) && this.sourceDraft !== null) throw new Error(this.sourceError);
      return this.query('project.snapshot');
    }
    this.requireAppliedSource();
    if (id === 'history.undo') return this.undo(edit.actor);
    if (id === 'history.redo') return this.redo(edit.actor);
    if (id === 'project.replace') {
      this.commitProject(parseProject(args.source), edit);
      return this.query('project.snapshot');
    }
    const project = this.requireProject();
    if (id === 'schematic.sheet.create') {
      const {
        project: next,
        schematicId,
        blockId,
      } = prepareSchematicSheet(project, args as Parameters<typeof prepareSchematicSheet>[1]);
      this.commit(next, edit, 'sheet-create');
      return { revision: String(this.revision), schematicId, blockId };
    }
    if (id === 'schematic.sheet.extract') {
      const { project: next, schematicId, blockId } = extractSchematicSheet(
        project, args as Parameters<typeof extractSchematicSheet>[1],
      );
      this.commit(next, edit, 'sheet-structure');
      return { revision: String(this.revision), schematicId, blockId };
    }
    if (id === 'schematic.sheet.update') {
      const input = args as SchematicSheetUpdate;
      const next = updateSchematicSheet(project, input);
      if (next !== project) this.commit(next, edit, 'sheet-structure');
      return { revision: String(this.revision), blockId: input.blockId };
    }
    if (id === 'project.rename') {
      this.commitProject({ ...project, name: displayName(args.name) }, edit);
      return this.query('project.snapshot');
    }
    if (id === 'project.net.delete') {
      const plan = this.previewNetDeletion(args as NetTarget);
      this.commit(plan.project, edit, 'net-delete');
      return { revision: String(this.revision), ...plan.summary };
    }
    if (id === 'project.tags.delete') {
      if (isSystemTag(args.tagId)) throw new Error('System tags cannot be deleted.');
      const tags = projectComponentTags(project.nativeFiles);
      const remaining = tags.filter((tag) => tag.id !== args.tagId);
      if (remaining.length === tags.length) throw new Error('This tag is no longer in the project.');
      this.commitProject(setProjectComponentTags(project, remaining), edit);
      return { revision: String(this.revision) };
    }
    if (id === 'part.tags') {
      if (isSystemTag(args.tagId) && (args.name !== undefined || args.color !== undefined))
        throw new Error('System tags have fixed names and colors.');
      if (args.tagId === SPICE_TAG) {
        const { next } = setSpiceMembers(project, [args.partId], args.assigned);
        if (next !== project) this.commitProject(next, edit);
        return { revision: String(this.revision) };
      }
      const tags = projectComponentTags(project.nativeFiles);
      if (args.tagId === PULSIM_TAG && args.assigned && !tags.some((t) => t.id === PULSIM_TAG))
        tags.push(pulsimTag());
      const updated = editComponentTag(
        projectSchematicSymbols(project).parts,
        tags,
        args as TagEdit,
      );
      const next = setProjectComponentTags(project, updated);
      if (next !== project) this.commitProject(next, edit);
      return { revision: String(this.revision) };
    }
    if (id === 'layout.drc.settings') {
      if (!project.pcb || project.pcb.id !== args.boardId)
        throw new Error('This PCB layout is no longer in the project.');
      let next = withNativePCBDesignRuleLimits(project, args.thresholds);
      if (args.componentRuleBounds !== undefined) {
        const rules = getProjectComponentRules(next);
        const updated = replaceComponentRuleBounds(next, rules, args.componentRuleBounds);
        if (updated !== rules) next = setProjectComponentRules(next, updated);
      }
      if (next !== project) this.commitProject(next, edit);
      const accepted = this.requireProject();
      return {
        revision: String(this.revision),
        boardId: project.pcb.id,
        settings: projectPCBDesignRules(accepted.nativeFiles),
        componentRuleBounds: {
          clearanceMm: componentClearance(getProjectComponentRules(accepted).bounds),
        },
      };
    }
    if (id === 'part.rules') {
      const rules = getProjectComponentRules(project);
      const next = replaceComponentRules(project, rules, args.fileId, args.partId, args.rules);
      if (next !== rules) this.commitProject(setProjectComponentRules(project, next), edit);
      return { revision: String(this.revision) };
    }
    if (id === 'pad.rules') {
      const rules = getProjectPadPlacementRules(project);
      const next = replacePadPlacementRules(project, rules, args.padId, args.rules);
      if (next !== rules) this.commitProject(setProjectPadPlacementRules(project, next), edit);
      return { revision: String(this.revision) };
    }
    if (id.startsWith('modelCad.')) {
      const preview = this.buildModelCadCommand(id, args);
      this.commitProject(preview.project, edit);
      return {
        revision: String(this.revision),
        ...(this.query('modelCad.get', { boardId: project.pcb!.id }) as object),
        ...(preview.object ? { object: structuredClone(preview.object) } : {}),
        ...(preview.objects ? { objects: structuredClone(preview.objects) } : {}),
      };
    }
    if (id === 'layout.footprint.draw') {
      if (!project.pcb || project.pcb.id !== args.boardId)
        throw new Error('This PCB layout is no longer in the project.');
      if (
        args.partId &&
        !projectSchematicSymbols(project).parts.some((part) => part.id === args.partId)
      )
        throw new Error('Choose a component from the schematic.');
      const result = prepareFootprintDrawing(project.pcb, args as FootprintDrawingInput);
      this.replaceBoard(result.board, undefined, 'edit', edit);
      return {
        revision: String(this.revision),
        boardId: project.pcb.id,
        footprintId: result.footprintId,
        selection: [result.footprintId],
      };
    }
    if (id.startsWith('layout.')) {
      const signal = this.options.calculateCopper && options.signal;
      if (signal && id === 'layout.teardrops') {
        const board = project.pcb;
        requireLayoutBoard(board, args.boardId);
        let counts: Awaited<ReturnType<typeof preparePCBTeardropsAsync>>['counts'] | undefined;
        return this.whileBoardCurrent(
          signal,
          (current) =>
            preparePCBTeardropsAsync(
              board,
              args as PCBTeardropInput,
              pcbFillRuleContext(project),
              this.options.calculateCopper,
              current,
            ),
          (prepared) => {
            counts = prepared.counts;
            return this.replaceBoardWithFill(prepared.board, undefined, 'edit', signal, edit);
          },
        ).then(() => ({ revision: String(this.revision), ...counts }));
      }
      if (signal && id === 'layout.fill') {
        const plan = planLayoutFill(project.pcb, args, pcbFillRuleContext(project));
        return this.withCalculatedCopper(plan, signal, (board) => {
          assertPCBLockedEdits(project.pcb!, board);
          const candidate = ownProject({ ...project, pcb: board }, project);
          return this.withBoardSource(candidate, signal, () =>
            this.commit(candidate, edit, 'refill'),
          );
        }).then(() => ({ revision: String(this.revision) }));
      }
      const result = executeLayout(project.pcb, id, args, {
        fillRules: pcbFillRuleContext(project),
        ...(id === 'layout.duplicate'
          ? { reservedReferences: projectSchematicSymbols(project).parts.map(({ ref }) => ref) }
          : {}),
      });
      // Explicit Fill also enables its target and supplies the requested minimum.
      if (id === 'layout.fill') this.commit({ ...project, pcb: result.board }, edit, 'refill');
      else if (signal) {
        const accepted = this.replaceBoardWithFill(
          result.board,
          undefined,
          result.footprintPosition ? 'footprint-position' : 'edit',
          signal,
          edit,
        );
        if (accepted instanceof Promise)
          return accepted.then(() => ({ revision: String(this.revision), ...result.result }));
      } else
        this.replaceBoard(
          result.board,
          undefined,
          result.footprintPosition ? 'footprint-position' : 'edit',
          edit,
        );
      return { revision: String(this.revision), ...result.result };
    }
    const schematic = findSchematic(project, args.schematicId);
    if (!schematic) throw new Error('This schematic file is no longer in the project.');
    if (id === 'schematic.tags.assign') {
      const rows = args.assignments as TagAssignment[];
      if (rows.reduce((n, row) => n + row.partIds.length, 0) > MAX_TAG_MEMBERSHIPS)
        throw new Error('Too many component assignments in one plan.');
      const spice = rows.filter((row) => row.tagId === SPICE_TAG);
      const stored = projectComponentTags(project.nativeFiles);
      if (rows.some((row) => row.tagId === PULSIM_TAG) && !stored.some((t) => t.id === PULSIM_TAG))
        stored.push(pulsimTag());
      const parts = projectSchematicSymbols(project).parts;
      const { tags, assigned: ordinary } = assignComponentTags(
        parts,
        schematic,
        stored,
        rows.filter((row) => row.tagId !== SPICE_TAG),
      );
      let next = ordinary ? setProjectComponentTags(project, tags) : project;
      let assigned = ordinary;
      if (spice.length) {
        if (
          spice.length !== 1 ||
          spice[0].name !== undefined ||
          spice[0].color !== undefined ||
          spice[0].partIds.some((id) => !schematic.parts.some((p) => p.id === id))
        )
          throw new Error('Assign SPICE once by ID to components on the current sheet.');
        const changed = setSpiceMembers(next, spice[0].partIds, true);
        assigned += changed.count;
        next = changed.next;
      }
      if (assigned) this.commitProject(next, edit);
      return { revision: String(this.revision), assigned };
    }
    let next: Circuit;
    let selection: string[] | undefined;
    switch (id) {
      case 'schematic.sheet.resize':
        next = resizeSchematicSheet(
          schematic,
          args.blockId,
          { width: args.width, height: args.height },
          args.handle,
        );
        selection = [args.blockId];
        break;
      case 'schematic.sheet.pin.move':
        next = moveSchematicSheetPin(schematic, args.blockId, args.pinId, args.position);
        selection = [args.blockId];
        break;
      case 'schematic.symbol.draw': {
        const result = prepareSymbolDrawing(
          schematic,
          args as SymbolDrawingInput,
          otherSheetReferences(project, schematic.id),
        );
        if (args.footprint) {
          if (args.footprint.boardId !== project.pcb?.id)
            throw new Error('This PCB layout is no longer in the project.');
          const packageResult = prepareFootprintDrawing(project.pcb ?? createEmptyPCB(), {
            ...args.footprint,
            partId: result.partId,
          });
          this.commitProject(
            this.projectWithBoard(replaceSchematic(project, result.circuit), packageResult.board),
            edit,
          );
          return {
            revision: String(this.revision),
            selection: [result.partId],
            footprintId: packageResult.footprintId,
          };
        }
        next = result.circuit;
        selection = [result.partId];
        break;
      }
      case 'schematic.operations': {
        const operations = extractProposal(
          '```openpe\n' + JSON.stringify(args.operations) + '\n```',
        );
        next = applyProposal(schematic, operations!);
        break;
      }
      case 'schematic.move':
      case 'schematic.drag':
        next = moveSelection(schematic, args.ids, args.delta, id === 'schematic.drag');
        break;
      case 'schematic.organize': {
        const moves = args.moves as { ids: string[]; delta: Point }[];
        const movable = new Set([
          ...schematic.parts.map(({ id }) => id),
          ...schematicSheetBlocks(schematic).map(({ id }) => id),
        ]);
        if (moves.some(({ ids }) => ids.some((id) => !movable.has(id))))
          throw new Error('Arrange moves symbols and sheet blocks on the specified schematic.');
        const moved = new Set<string>();
        next = schematic;
        for (const { ids, delta } of moves) {
          if (!delta.x && !delta.y) continue;
          next = moveSelection(next, ids, delta, false, true);
          for (const id of ids) moved.add(id);
        }
        // Route only the final positions against the accepted drawing, once.
        if (moved.size)
          next = rerouteSelectionConnections(schematic, next, [...moved], true, !args.simplify);
        if (args.simplify) next = simplifyWires(next, [], true);
        if (next !== schematic) {
          const pages = projectSchematicPages(project);
          const before = schematicConnectivity(pages);
          const after = schematicConnectivity(pages.map((page) =>
            page.circuit.id === schematic.id ? { ...page, circuit: next } : page,
          ));
          // Connected drag and simplification may replace local wire and junction records.
          const replacedGeometry = new Set([...schematic.wires, ...schematic.junctions].map(({ id }) => id));
          assertSheetConnectivity(before, after, [...before.anchors].filter(([id]) =>
            !replacedGeometry.has(id) || after.anchors.has(id),
          ));
        }
        break;
      }
      case 'schematic.transform':
        next = transformSelection(schematic, args.ids, args.operation, args.pivot);
        break;
      case 'schematic.pose':
        next = previewSchematicMove(
          schematic,
          args.ids,
          args.anchor,
          args.target,
          args.operations,
          args.connected,
        );
        break;
      case 'schematic.delete':
        next = removeSelection(schematic, args.ids);
        break;
      case 'schematic.duplicate': {
        const result = duplicateSelection(
          schematic,
          args.ids,
          args.delta,
          otherSheetReferences(project, schematic.id),
        );
        next = result.circuit;
        selection = result.selection;
        break;
      }
      case 'schematic.paste': {
        const snapshot = findSchematic(parseProject(args.source), args.schematicId);
        if (!snapshot) throw new Error('Copy a selection from this document first.');
        const result = pasteSchematicSelection(schematic, snapshot, args.ids, args.delta);
        next = result.circuit;
        selection = result.selection;
        break;
      }
      case 'schematic.wire':
        next = commitWireRoute(schematic, args.points);
        break;
      case 'schematic.wires':
        next = commitWireRoutes(schematic, args.routes);
        break;
      case 'schematic.annotation':
        next = saveAnnotation(schematic, args.text, args.position as Point, args.id).circuit;
        break;
      case 'schematic.note.properties':
        next = prepareSchematicNoteProperties(schematic, args.id, args.changes);
        if (next === schematic) return { revision: String(this.revision) };
        break;
      case 'schematic.label': {
        const result = saveLabel(schematic, args);
        next = result.circuit;
        selection = [result.id];
        break;
      }
      case 'schematic.noConnect': {
        const result = placeNoConnect(schematic, args.position);
        next = result.circuit;
        selection = [result.id];
        break;
      }
      case 'schematic.text.position':
        if (
          !args.id.startsWith('field/') &&
          !schematicTexts(schematic.original).some((text) => text.id === args.id)
        )
          throw new Error('Select a component field, sheet name or annotation text.');
        next = moveText(schematic, args.id, args.position);
        break;
      case 'schematic.simplify':
        next = simplifyWires(schematic);
        break;
      case 'part.section':
        next = prepareSchematicSection(schematic, [args.partId], args.section);
        break;
      case 'part.properties':
      case 'part.participation': {
        const part = schematic.parts.find((part) => part.id === args.partId);
        if (!part)
          throw new Error(
            'This component no longer exists. Query the current project and try again.',
          );
        next = {
          ...schematic,
          parts: schematic.parts.map((unit) => {
            if (unit.ref !== part.ref) return unit;
            const edited = { ...unit };
            if (id === 'part.participation') {
              edited.excludeFromSimulation = !args.included;
              return edited;
            }
            const fields = (args.fields ??
              Object.entries(partFields(unit)).map(([name, value]) => ({
                name,
                value,
              }))) as FieldRow[];
            const change = preparePartProperties(
              unit,
              args.reference ?? unit.ref,
              args.value ?? displayPartValue(unit),
              fields,
            );
            if (change) {
              Object.assign(edited, change);
              if (unit.raw)
                edited.raw = unit.raw.filter(
                  (node) =>
                    !Array.isArray(node) ||
                    node[0] !== 'property' ||
                    ['Reference', 'Value'].includes(val(node)) ||
                    Object.hasOwn(change.fields, val(node)),
                );
            }
            if (args.position && unit.id === part.id) {
              edited.x = preparePartGeometry('x', args.position.x);
              edited.y = preparePartGeometry('y', args.position.y);
            }
            if (args.rotation !== undefined && unit.id === part.id)
              edited.rotation = preparePartGeometry('rotation', args.rotation);
            return edited;
          }),
        };
        break;
      }
      default:
        throw new Error(`Unknown Core command: ${id}.`);
    }
    this.replaceSchematic(next, undefined, edit);
    return { revision: String(this.revision), ...(selection ? { selection } : {}) };
  }
}
