# Component tags, nets and highlights

[Documentation](../README.md) · [Schematic](README.md)

Tags group components across editors. Net membership follows geometry. See the [tag and net commands](API.md#component-tags) and [highlight controls](../design/panels.md#cross-mode-component-highlighting).

[Component tags](#component-tags) · [Net deletion](#net-deletion) · [Tags, nets and highlights](#tags-nets-and-highlights)

## Component tags

Core exposes two permanent [simulation tags](../projects/records.md#component-tags) independently of plugin state. A mixed sheet assignment updates native SPICE flags and stored memberships in the same commit. Removing the last member leaves each system tag available.

Component Properties, Visualization and Agent use [`part.tags`](API.md#component-tags) to
assign or remove a tag or edit its shared name and color in one transaction
with the usual revision, Source and close gates. The [native variable](../projects/records.md#component-tags)
participates in Save, recovery and history. Highlighting is presentation only.

[`project.tags.delete`](API.md#component-tags) removes the named custom tag ID and
all its memberships, including unresolved ones, in one project edit. Other
tags, symbols and connections remain intact. Clearing the last tag removes
the native variable. Unknown IDs reject the edit.

[`schematic.tags.assign`](API.md#component-tags) adds memberships for a single
sheet. Core validates the complete batch against that sheet and the shared
project tag limits before publishing it. Units share their component's owner.
Existing tags keep their names, colors and members. A batch that adds nothing
leaves the revision and history unchanged.

New projects start with an empty **Default** tag (`default`, `#0aab86`).
[Bundled examples](../examples/README.md#editing-and-agent-access) omit this initial tag.
When an edit adds components on any sheet, Core adds them to that tag in
the same undo step. This includes duplicates, pasted components and virtual
parts. Copies receive only this initial stored membership and retain their native SPICE flag. Adding another unit
of an existing component preserves its current assignments.

The tag keeps its ID through name and color edits. If that ID is absent,
Core reuses a tag named **Default** under the normal name comparison rules
or creates one on the next addition. Removing a membership or deleting the
tag leaves previous components unassigned to it. Opening a project never
adds memberships. Only explicit assignments contribute to counts, highlighting
and tagged route analysis. Exceeding a [tag limit](../projects/records.md#component-tags)
rejects the whole edit.

A component can belong to several tags. Distinct units of the same symbol
with a shared reference use the lowest unit number as owner. Ordinary deletion
keeps the assignment on a surviving unit or removes it in the same undo edit.
Copies have fresh IDs. Layout and Assembly follow the footprint's native
symbol link. A board-only footprint has no schematic tag target.
Source and history restore their supplied assignments directly.

## Net deletion

The [preview and command](API.md#net-deletion) use the same project-wide
schematic contacts as net highlighting. The chosen name must be unique on
the requested side. Match the other side by exact name or by physical pin
and pad number through linked footprints, checking both directions.
Generated wire numbers cannot link by name. Ambiguous references, splits
and merges block deletion. A net present on only one side can be removed there.

Use `removeSelection` on each affected sheet for wires, junctions, labels
and single-pin power inputs that name the net. Keep sheet interfaces and
physical components. Reject remaining direct pin contacts, implicit
connections and power markers bound to footprints. Remove the PCB net,
its tracks, vias and board copper zones, clear pad assignments and refresh
affected fills. Preserve footprints, pads and unrelated routing. Locked
objects, unsupported copper edits and failed fills block the whole change.

ProjectCore keeps one immutable prepared candidate for the current revision
and returns only counts and names. The preview creates no history. The
command rechecks the edit gates and retains the prepared board in one
whole-project undo step. A revision change invalidates the candidate.

## Tags, nets and highlights

The project-scoped tag provider and the shared `useNetHighlight` hook coordinate [mutually exclusive highlights](../design/panels.md#properties-visualization-and-selection). Each mounted editor owns its net choice. The tag color editor keeps a separate project draft and submits the shared [tag command](API.md#component-tags) through an existing member.

Layout and interactive Assembly send the displayed board and one selected tag and its members to a dedicated [tag connection](../layout/display.md#tag-connections) worker. Assembly can instead request a single board net.

All three editors share the Nets panel. It requests a [net deletion preview](#net-deletion) from ProjectCore and submits the reviewed target against the same revision. Layout and Assembly keep local airwire visibility. Opening Assembly Nets uses prepared PCB connectivity when available.

For the exact internally owned board, the mounted Assembly view retains up to six successful, warning-free results keyed by the tag ID, ordered membership and color or by the net ID alone. It skips caching keys over 65,536 characters or results over 8,192 combined nets, gaps, paths, steps and vertices of distinct fill polygons.

The worker treats each connected saved pour as one junction for both tag and net inspection. The worker then resolves native trace intervals between the selected contacts within each sheet. Layout and Assembly group the strokes by layer and share one contour per participating sheet. The Layout Parasitics layer key scopes emphasis to its measurement results.
