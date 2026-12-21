# Architecture source

[architecture.drawio](architecture.drawio) is the editable architecture source for OpenPE. Open it with diagrams.net or a compatible editor. [The architecture contract](../docs/ARCHITECTURE.md) maps modules and artifacts to code; [AGENTS.md](../AGENTS.md) defines engineering requirements.

The single Architecture sheet shows implemented modules and call/data flow, not import dependencies or separate processes. Human and Agent adapters share the Uniform API. Core owns design transactions; host adapters own file access and execution. Native projects, STEP/OpenSCAD exports and private stores remain separate.

Update the diagram and contract together when implemented boundaries change. `npm run check:architecture` checks code imports; `capabilities.list` defines mounted capability availability.

[vision.drawio](vision.drawio) preserves the original Page-2 concept in the Original Page-2 sheet and adapts it to the current project in the Vision sheet. Solid nodes show the implemented foundation; dashed nodes describe future task goals, analytical studies and broader reviewed guidance. Future labels are conceptual directions, not registered APIs, supported features or delivery commitments. The vision retains ProjectCore transactions, native KiCad ownership, scoped tools and host execution boundaries; the current architecture and feature contracts remain authoritative for implemented behaviour.

## README images

Both READMEs share the workspace screenshot and Assembly render with the [website](https://github.com/Open-Power-Electronics/open-power-electronics.github.io/tree/main/public/media). All four views use the native [EMC Flyback project](../docs/EMC-FLYBACK.md) in the OpenPE v0.3.0 renderer in an isolated browser session. They require no Agent replies or simulation results.

| File under `readme/`          | View in OpenPE                                                                        | File under the website’s `public/media/` |
| ----------------------------- | ------------------------------------------------------------------------------------- | ---------------------------------------- |
| `workspace.webp`              | Light theme, Layout with T1 selected, bundled plugin tools and an empty Agent session | `workspace.webp`                         |
| `primary-loop-schematic.webp` | Schematic with **Visualization → Tags → Primary loop** selected                       | README only                              |
| `primary-loop-layout.webp`    | Layout with the same tag active, including the saved copper pours                     | README only                              |
| `model-cad.jpg`               | Assembly render of the populated PCB and 33 solids from `emc-flyback.FCStd`           | `openpe-workflow-demo.jpg`               |

Keep the 2× WebP captures lossless. The 2048 × 1152 Assembly render uses 128 samples per pixel and also supplies the website’s social preview. The first frame shows the same assembly on white without a logo, axes or scale. The OpenPE mark and name fade in with the website headline during playback. Its poster comes from the first frame of the web video. The [design attribution](../README.md#acknowledgements) applies to all four views.

## Home artwork

[The Home circuit texture](../public/brand/site-circuit.svg) comes from the OpenPE website's `src/assets/site-circuit.svg`. The app uses its geometry as a mask with theme-aware colours.
