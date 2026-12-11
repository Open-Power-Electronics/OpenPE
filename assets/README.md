# Architecture source

[architecture.drawio](architecture.drawio) is the editable architecture source for OpenPE. Open it with diagrams.net or a compatible editor. [The architecture contract](../docs/ARCHITECTURE.md) maps modules and artifacts to code; [AGENTS.md](../AGENTS.md) defines engineering requirements.

The single Architecture sheet shows implemented modules and call/data flow, not import dependencies or separate processes. Human and Agent adapters share the Uniform API. Core owns design transactions; host adapters own file access and execution. Native projects, STEP/OpenSCAD exports and private stores remain separate.

Update the diagram and contract together when implemented boundaries change. `npm run check:architecture` checks code imports; `capabilities.list` defines mounted capability availability.

[vision.drawio](vision.drawio) preserves the original Page-2 concept in the Original Page-2 sheet and adapts it to the current project in the Vision sheet. Solid nodes show the implemented foundation; dashed nodes describe future task goals, analytical studies and broader reviewed guidance. Future labels are conceptual directions, not registered APIs, supported features or delivery commitments. The vision retains ProjectCore transactions, native KiCad ownership, scoped tools and host execution boundaries; the current architecture and feature contracts remain authoritative for implemented behaviour.

The images under `readme/` come from the OpenPE website repository
(`Open-Power-Electronics/open-power-electronics.github.io`).

- `readme/workspace.webp` comes from `public/media/workspace.webp`. It shows the EMC Flyback layout with transformer T1 selected. The status-bar text "Could not load models." was masked in the pixels.

- `readme/schematic-simulation.jpg` comes from `public/media/clips/spice.jpg`. It shows an optocoupler and shunt-reference feedback schematic beside a VOUT transient chart comparing Baseline and Tuned traces inside a ±1% band.

- `readme/pcb-layout.jpg` comes from `public/media/clips/layout.jpg`. It shows Before and After PCB copper around D3, D7, C18 and C19, with a small editor inset.

- `readme/model-cad.jpg` comes from `public/media/clips/case.jpg`. It shows an enclosure with the lid raised over a populated board, PCB and Lid controls, and a small Model inset.

[The Home circuit texture](../public/brand/site-circuit.svg) comes from the OpenPE website's `src/assets/site-circuit.svg`. The app uses its geometry as a mask with theme-aware colours.
