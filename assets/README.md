# Architecture source

[architecture.drawio](architecture.drawio) is the editable architecture source for OpenPE. Open it with diagrams.net or a compatible editor. [The architecture contract](../docs/ARCHITECTURE.md) maps modules and artifacts to code; [AGENTS.md](../AGENTS.md) defines engineering requirements.

The single Architecture sheet shows implemented modules and call/data flow, not import dependencies or separate processes. Human and Agent adapters share the Uniform API. Core owns design transactions; host adapters own file access and execution. The host saves [original project files](../docs/projects/README.md#project-files) together. Altium import creates a separate project. STEP and OpenSCAD exports and private stores have independent lifecycles.

Update the diagram and contract together when implemented boundaries change. `npm run check:architecture` checks code imports; `capabilities.list` defines mounted capability availability.

[vision.drawio](vision.drawio) preserves the original Page-2 concept in the Original Page-2 sheet and adapts it to the current project in the Vision sheet. Solid nodes show the implemented foundation; dashed nodes describe future task goals, analytical studies and broader reviewed guidance. Future labels are conceptual directions, not registered APIs, supported features or delivery commitments. The vision retains ProjectCore transactions, project file ownership, scoped tools and host execution boundaries; the current architecture and feature contracts remain authoritative for implemented behaviour.

## README images

Both READMEs use [architecture.svg](readme/architecture.svg) for a compact view of the [architecture layers](../docs/ARCHITECTURE.md#architecture-layers). It follows the workflow video's layout with Core and Plugins below the Uniform API.

Both READMEs use `<picture>` to switch the [logo](../docs/design/foundation.md#brand-signal-e), badges and project views with `prefers-color-scheme`. The architecture SVG switches its own palette. All four views show the native [EMC Flyback project](../docs/examples/emc-flyback.md). The workspace, schematic and layout screenshots were captured in an isolated browser session from the development build after v0.3.1, with dimensions grouped under **Graphics** in Layout’s **Selection** panel. The Assembly renders come from v0.3.0. These views require no Agent replies or simulation results.

| View in OpenPE | Light image under `readme/` | Dark image under `readme/` |
| --- | --- | --- |
| Layout with T1 selected, bundled plugin tools and an empty Agent session | `workspace.webp` | `workspace-dark.webp` |
| Schematic with **Visualization → Tags → Primary loop** selected | `primary-loop-schematic-light.webp` | `primary-loop-schematic.webp` |
| Layout with the same tag active, including the saved copper pours | `primary-loop-layout-light.webp` | `primary-loop-layout.webp` |
| Assembly render of the populated PCB and 33 solids from `emc-flyback.FCStd` | `model-cad-light.jpg` | `model-cad.jpg` |

Keep the 2× WebP captures lossless. Both Assembly renders use 128 samples per pixel. The [website](https://github.com/Open-Power-Electronics/open-power-electronics.github.io/tree/main/public/media) shares the light workspace screenshot and uses the 2048 × 1152 dark Assembly render for its social preview and `openpe-workflow-demo.jpg`. The 2560 × 1440 light render shows the same assembly on white without a logo, axes or scale, as in the opening frame of the workflow video. The [design attribution](../README.md#acknowledgements) applies to all four views.

## Home artwork

[The Home circuit texture](../public/brand/site-circuit.svg) comes from the OpenPE website's `src/assets/site-circuit.svg`. The app uses its geometry as a mask with theme-aware colours.
