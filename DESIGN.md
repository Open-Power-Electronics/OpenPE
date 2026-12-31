# OpenPE design contract

[Documentation](docs/README.md)

Use the shared rules for controls, focus, layout and colour. Each feature guide describes how those rules apply to its own tools. Dimensions are defaults. User typography can increase control height without scaling the interface.

## Shared interface

| Design decision | Specification |
| --- | --- |
| Colour, typography, spacing and identity | [Visual foundation](docs/design/foundation.md) · [Signal E](docs/design/foundation.md#brand-signal-e) |
| Window structure and navigation | [Application shell](docs/design/shell.md) · [Settings and appearance](docs/design/shell.md#settings-and-appearance) |
| Toolbars, menus and modal actions | [Tool settings](docs/design/controls.md#toolbars-and-tool-settings) · [Canvas menus](docs/design/controls.md#canvas-menus) · [Dialogs and native actions](docs/design/controls.md#dialogs-and-native-actions) |
| Panels, navigation and highlighting | [Properties and Selection](docs/design/panels.md) · [Panel find](docs/design/panels.md#panel-find) · [Annotations](docs/design/panels.md#annotations) |

## Feature interactions

| Area | Controls and behaviour |
| --- | --- |
| Projects | [Home and recovery](docs/projects/home.md) · [Source editor](docs/projects/source.md#source-editor) · [Review mode](docs/projects/version-history.md#review-mode) |
| Agent | [Conversations](docs/agent/conversations.md) · [Composer and queue](docs/agent/composer.md) · [Tools, reviews and questions](docs/agent/reviews.md) |
| Schematic | [Canvas and sheets](docs/schematic/README.md) · [Component tags and nets](docs/schematic/nets.md) |
| Components | [Chooser](docs/components/chooser.md) · [Properties and rules](docs/components/properties.md) · [Draw component](docs/components/drawing.md) |
| Layout | [Selection, placement, routing and camera](docs/layout/controls.md) · [Measurement and export](docs/layout/measurement.md) |
| Assembly | [Toolbar and selection](docs/assembly/controls.md) · [Sketches and solids](docs/assembly/controls.md#sketches-and-grid) |
| Checks | [Project Rules and reports](docs/rules/controls.md) |
| Plugins | [Catalog and lifecycle](docs/plugins/MAINTENANCE.md#page-and-categories) · [Simulation and analysis controls](docs/plugins/CONTROLS.md) |

## Product, language and scope

The descriptor/native title is **OpenPE · Electrical Engineering Studio**. UI copy, accessible names/descriptions, dialogs and errors are English; Agent responses may follow the user's language. Preserve standard electrical symbols, references and units.

Keep Agent conversation left and editor right. Schematic, Layout, Assembly and Source share the current project. [Review mode](docs/projects/version-history.md#review-mode) floats over the active drawing and preserves the surrounding editor layout. Up to 12 projects can remain open, each with a root schematic, optional child sheets and an optional linked PCB. Manufacturing export and Layout/Assembly use the linked board.

Use quiet neutral surfaces, compact controls and the original Signal E identity. Keep editing space visually dominant and reserve saturated green for recognisable actions, active states and electrical marks. Manual editing, documented ERC/DRC, bounded Model CAD and supported simulation follow the limits in their linked feature contracts. Datasheets are read-only reviewed references.

Show actual state: CLI detection differs from authentication/runtime support; pending reviews differ from completed edits; dirty/recovery/save states differ. Never fabricate onboarding conversations or verification.

The [architecture index](docs/ARCHITECTURE.md) locates the implementation. [Original project files](docs/projects/README.md) and [Core](docs/CORE.md) define which changes affect the design and undo history.

## References

- [Open Design architecture](https://github.com/nexu-io/open-design/blob/main/docs/architecture.md) and [tokens](https://github.com/nexu-io/open-design/blob/main/apps/web/src/styles/tokens.css) are research references.
- [KiCad schematic painter](https://docs.kicad.org/doxygen/sch__painter_8cpp_source.html) and [PCB painter](https://docs.kicad.org/doxygen/pcb__painter_8cpp_source.html)
- [Local design research and provenance](references/README.md)
