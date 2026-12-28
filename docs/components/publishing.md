# Component geometry and publication

[Documentation](../README.md) · [Components](README.md)

Use the [drawing editor](drawing.md) to prepare a draft. The [drawing API](drawing-api.md) covers the corresponding symbol and footprint inputs.

[Custom component drawings](#custom-component-drawings) · [Component drawing transactions](#component-drawing-transactions) · [Component drawings and Assembly](#component-drawings-and-assembly)

## Custom component drawings

Draw component has three tabs. Symbol and Footprint use shared Core commands
to create or edit native embedded symbols and footprints. Symbol drawing
supports one unit with rectangles, circles,
polylines and typed/numbered pins, up to 256 graphics and 256 pins. Unsupported
primitives or multiple units fail before editing; Source retains the original.
Existing connected numbered terminals cannot move or disappear, and assigned
simulation pin numbers remain. Other instances retain their own definitions.

Copy existing uses a placed project's editable symbol or footprint geometry as
the basis for a new local drawing. Footprint copies use front-side local geometry
and receive fresh pad and graphic IDs when committed. Source connectivity, assignments,
locks and STEP links stay with the original. The drawing editor rejects copies
whose native geometry it cannot reproduce. Saving or placing a new footprint
commits its link to the selected eligible schematic component.

### Footprint geometry

Footprint drawing uses package-local pads and artwork, up to 2,000 pads and
10,000 graphics. Canonical pad/graphic schemas remain authoritative. New packages
can be board-only or linked to an unassigned primary-sheet component. Editing
retains package pose/side/library identity, IDs, net assignments, models, zones
and hidden native properties. Connected pad numbers/removal and routed pad
copper geometry changes are blocked. Changed copper is checked against the
existing bounded DRC engine and default thresholds, including hidden/fixed
geometry; unrelated pre-existing violations do not prevent artwork-only edits.
This does not establish full DRC coverage or manufacturing readiness.

### Model geometry and alignment

The Model tab starts a local STEP drawing. It shares Assembly's
[Model CAD](../assembly/cad.md) sketch tools, machining profiles, planar Boolean
regions, edge treatments and solid combinations. It also retains the small
box, cylinder and tube tools for pins and contacts. Solids below the Assembly
minimum dimension and tubes use the dedicated numeric editor. Start before
linking a footprint. A linked footprint supplies pad guides, contact estimates
and alignment targets. Saving or placing a model requires one unlocked
footprint to own the native model reference.
Centers use local millimetres with +Y up and +Z away from the PCB.
Z = 0 is the mounting plane for a new link. Back-side pad guides undo the
native mirror. Existing slots retain their scale, rotation and offset.
The bore runs through the cylinder along its local axis before rotation.
Seating places the lowest point of a rotated untreated primitive or extruded
profile on local Z = 0. For Boolean and edge-treated bodies use the Z field.
Pad alignment and contact estimates use the untransformed mounting frame.
Separate solids may overlap in the analytical STEP. Combine consumes the two
chosen operands in the local drawing.

In Model, sketch references are footprint pads, imported instances and local
bodies. The grid setting supplies drawing and move increments. Pad snap uses
the installed pad or drill center in drawing coordinates. **Measure distance**
or M on the idle Model canvas measures visible mesh surfaces in the local
STEP frame. Vertex snapping and Alt follow Assembly. Measurement and visibility
stay outside history. The seven view presets and projection button retain the
orbit target. Sketching temporarily uses an orthographic workplane.

Advanced solids require an exact prepared preview from the local CAD service.
Each accepted feature changes the drawing in one local step. The draft keeps
up to 32 history entries. Project publication uses the existing
[component drawing transaction](#component-drawing-transactions).
The saved STEP contains geometry and the native reference retains placement.
Individual shape history, display materials and draft IDs stay local.

Estimate contacts from pads uses numbered electrical pads for a new link.
SMD contacts start as 0.2 mm thick boxes matching each pad’s local size and
rotation. Plated leads start as 3 mm cylinders centered on the drill at
Z = −0.5 mm, with diameter 80% of the drill width. These are editable
approximations. Check package dimensions and clearances against the datasheet.
The editor does not reconstruct solids from existing STEP files. See
[component STEP models](../assembly/API.md#component-step-models) for geometry bounds.

## Component drawing transactions

Custom component drawings use pure `lib/schematic/symbol-drawing.ts` and
`lib/footprint-drawing.ts` through `schematic.symbol.draw` and
`layout.footprint.draw`. GUI and Agent submit the same complete local drawing.
Symbols fork an embedded definition for the edited instance, preserving other
instances, native fields and fixed numbered connected terminals. Footprints
retain package/pad/graphic identities, nets, models and native metadata; new
records receive fresh IDs. Routed contacts and bounded copper collisions reject
the complete drawing. Assignment changes share the originating board edit and
whole-project undo. Accepted fills still refresh through central commit.

The drawing editor prepares selected catalog geometry in a local draft and
submits it to the same creation commands with no existing-object target.
Symbols use the single-unit editable primitive subset. Footprints use validated
front-side geometry with fresh pad, graphic and reference point identities at
commit. Unsupported geometry is rejected before replacing the draft. Catalog
browsing and loading geometry stay local until project Save or Place commits a
custom drawing. Project Save prepares pending drafts through the same revision-
checked capabilities before writing native files. Separate accepted drawings
remain individually undoable and pending drafts remain available if a later
drawing or the native write fails.
New drawings use the shared component name. The editor derives bounded native
footprint and STEP names from it before invoking the existing creation commands.
Blank names use a numbered Comp name. New drawing advances the number, and
reopening a project continues beyond its saved numbered drawings.
For a linked catalog import, the drawing editor fetches the original footprint
and previews its model references. The existing library package service prepares
portable STEP references before commit. Core commits a paired symbol and
footprint with those references in one transaction. Its board assignment and
fill validation are shared with ordinary footprint edits.

`layout.footprint.get` projects the same editable drawing as the inspector.
Optional contact estimates and the local 3D preview have no document authority.
The read-only `layout.model.transform` query and the editor use the same pure
solid operations. Shared Assembly feature tools in Model return an exact
validated shape to the local drawing. Prepared shapes require the matching
geometry key before acceptance. A combination consumes just its two operands.
Only the editor holds drawing IDs, pending fields and local undo. Neither
sketch completion nor accepting a local extrusion changes the project Assembly.
After the host prepares a [component STEP](../assembly/API.md#component-step-models),
`layout.model.draw` rechecks revision, active project, destination, Source,
cancellation and close state. One `layout.footprint.properties` transaction
assigns the portable reference. Undo restores the previous model list.

## Component drawings and Assembly

`components/parts/ComponentDrawingEditor.tsx` and `components/parts/useComponentStepDrawing.tsx`
own local symbol, footprint and 3D model drafts. They invoke the same Core commands
as Agents and share `lib/assembly/component-model-edit.ts` for draft transformations. Pure
`lib/schematic/symbol-drawing.ts` and `lib/footprint-drawing.ts` prepare native embedded
definitions; Core owns assignment changes and the one accepted undo transaction.
The drawing editor gets catalog details from the shared library chooser through
existing capabilities, then converts supported geometry to a local draft.
Linked symbol imports prepare the footprint and model references for the same
Core transaction. The Model view gets exact meshes through the existing library
or project preview route and keeps authored solids in local draft state.
`useModelCadTools` shares drawing, profile and feature operations across
Assembly and Model. `component-cad.ts` maps local drawing IDs to geometry
and poses. `component-cad-view.ts` places the common sketch and prepared
mesh scenes in the STEP frame. `ModelViewControls` and
`model-surface-measurement.ts` share view presets and visible-surface picking.
Assembly commits project CAD commands. Model accepts a prepared feature into
the drawing and submits its bodies only when publishing the model.
Drawings use the existing native design formats. The desktop
component drawing route accepts bounded local solids validated by the generated
`lib/assembly/component-step.ts` service bundle, which imports the generated Model CAD
validator. The analytical kernel generates STEP
and the host tessellates and caches the verified bytes. The shared library
capability assigns the prepared resource through Core. Project-level Model CAD
can [represent a footprint](../assembly/README.md#model-resolution-and-alignment) by UUID.
Core validates the link against the PCB. The Assembly viewport and ARC share
the committed links. The renderer gains no file or process authority.
