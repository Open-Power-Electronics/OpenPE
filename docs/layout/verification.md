# Layout examples and verification

[Documentation](../README.md) · [Layout](README.md)

Use the [verification catalog](../development/verification.md) for related editor and host checks.

[Examples](../examples/README.md) lists the native projects and pinned resources.
[EMC Flyback verification](../examples/emc-flyback.md) describes the reference comparisons.

To compare OpenPE's all-zone refill with KiCad 10 on LM25017, copy the bundled
`.kicad_pcb` and matching `.kicad_pro` into a scratch directory. Run
`kicad-cli pcb drc --refill-zones --save-board -o <report> <scratch-board>`
with KiCad 10.0.1, then run
`node --import tsx scripts/check-lm25017-fill-parity.ts <scratch-board>`.
The read-only check compares each enabled copper zone by UUID and layer. It
requires exact contour segments and island flags, ignoring polygon order,
starting vertices and winding. It exits unsuccessfully on any difference.
Passing the bundled PCB directly compares against its saved contours.

For BLDC Inverter, LLC Converter and Battery Balancer, copy each example's
PCB, project settings and available rule file into `<scratch>/<example-id>/`
and run the same KiCad command on each copy. Run
`node --import tsx scripts/check-native-refill.ts <scratch>` with the built
kernel. The check executes the Core fill command, reopens its native output,
verifies undo and reports added and missing area in mm² by zone and layer.
Amounts are summed per zone and can count overlapping zones separately.
This comparison measures differences and does not establish DRC parity.

Follow the [verification and opt-in requirements](../../AGENTS.md#verification-and-delivery) for native, graphical and performance checks. See also [Assembly checks](../assembly/verification.md), [Layout Parasitics checks](../plugins/layout-parasitics.md#verification), [Power Integrity checks](../plugins/power-integrity.md#verification) and [performance measurements](../development/performance.md).

| Check | Scope |
| --- | --- |
| `node scripts/ui/layout/notices.mjs` | Active-Clamp Forward opens without a routing warning. Unsupported tools and the X shortcut show a dismissible notice at the bottom right of the canvas. |
| `tests/pcb/project-sync.test.ts`, `tests/pcb/layout.test.ts`, `tests/pcb/routing.test.ts`, `tests/pcb/fill.test.ts`, `tests/pcb/fill-incremental.test.ts`, `tests/pcb/footprint-press.test.ts`, `tests/pcb/dynamic-fill.test.ts` | Synchronization, geometry, routing, dynamic fill transactions, incremental refill parity and footprint press-drag targeting |
| `tests/pcb/properties.test.ts`, `node scripts/ui/layout/properties.mjs` | Unified object fields, pad/via classification, native geometry/rules, undo and rejected drafts |
| `node scripts/ui/layout/editing.mjs 'properties actions'` | Upper-right actions for selected objects and groups, icon-only fill, rejection and IME guards |
| `tests/pcb/track-chain-drag.test.ts`, `tests/fixtures/emc-track-drag-kicad10.json` | Ten installed KiCad 10.0.1 EMC references, tested in Shove/Walk Around through GUI and Agent paths; sampled centerlines, same-chain selection, native roundtrip and undo |
| `tests/layout/drag-capabilities.test.ts` | Agent discovery, picked corners, explicit constrained placement, GUI result parity, revision/Source barriers and native undo |
| `tests/pcb/placement-suggestion.test.ts`, `node scripts/ui/layout/placement-suggestion.mjs` | Shadow settings persistence, marquee preview, exact Tab placement, keyboard and lifecycle guards, native geometry and one-step undo |
| `node scripts/ui/layout/tag-paths.mjs` | Flyback tag switching, static copper and fills, disconnected pads, DC and AC route measurements, layer emphasis, cancellation and selected-pair copy and import |
| `node scripts/ui/workspace/component-delete.mjs`, `node scripts/ui/assembly/cad.mjs --delete-actions` | Shared upper-right actions; Assembly component/CAD removal, Agent parity, IME/Source/draft gates and native undo |
| `tests/pcb/teardrops.test.ts`, `tests/kicad/pcb-teardrops.test.ts`, `tests/examples/power.test.ts` | Teardrop shape, clearance, scopes, cancellation, GUI and Agent byte parity, native undo and ADP1074 refill |
| `tests/layout/teardrop-settings.test.ts` | Teardrop field labels, default net scope, text-only type and shape selectors, shared parameters and mixed settings |
| `node scripts/ui/layout/copper-fill.mjs` | Properties fill, selected-zone Core/native clearance, teardrop menu sizing, dropdown and canvas net picking, direct application, mode switching, IME, Source and undo |
| `tests/pcb/fill-preview.test.ts`, `tests/pcb/fill-worker.test.ts`, `tests/pcb/fill-worker-client.test.ts`, `tests/layout/copper-retention.test.ts` | Bounded real copper preview, continuous Worker progress, stale/cancelled results, temporary gap masks and retained drawing frames |
| `node --import tsx scripts/check-renderer-workers.mjs` after `npm run build` | Node loads production workers and checks Wasm calls, airwires, display, copper fills, DRC, Assembly surfaces, meshes, Render geometry and textures |
| `tests/pcb/track-drag.test.ts`, `tests/pcb/track-drag-copper-key.test.ts`, `tests/pcb/track-shove.test.ts`, `tests/pcb/track-joint-drag.test.ts` | Connected/free-angle geometry, contacts, owned-key reuse and bounds |
| `tests/layout/camera-frame-reserve.test.ts`, `node scripts/ui/layout/compositor.mjs`, `node scripts/ui/layout/frame-reserve.mjs` | Camera scheduling, finite frame coverage, exact rebase, picking, captures and pixels |
| `tests/pcb/geometry-kernel.test.ts` | Numeric parity, work limits, cutouts, contacts, pours and native bytes with and without Rust |
| `node scripts/ui/layout/sync.mjs`, `node scripts/ui/layout/editor.mjs` | Linked sync and interactive editing with an isolated workspace and mocked desktop bridge |
| `node scripts/ui/layout/routing.mjs`, `node scripts/ui/layout/track-drag.mjs` | Isolated Layout routing and drag previews |
| `node scripts/ui/workspace/object-retention.mjs --status-layout` | Three drawing/inspector regions, drawing-only footers, aligned actions, mode header, sidebar resize/visibility, retained cameras and Grid keyboard/IME focus |
| `node scripts/e2e/new-project.mjs` | Opt-in desktop: blank-project wiring, package placement, copper routing, board outline and Assembly edits; native Save/Save as and reopening in a fresh process |

`tests/pcb/contact-intervals.test.ts` compares ordered broad-phase candidates with
exhaustive interval filtering, including inclusive epsilon boundaries. The Shove
suite compares both small and indexed stationary nets with exhaustive drilled,
rotated and multilayer copper contacts.

Two-point measurement state, finite/invalid picks, visible signed deltas/angles,
unnumbered scale-bar-aligned graduations, visible component centers and
surface/estimated-body picking, snap candidates and visible drawing anchors are
covered by `tests/drawing/canvas-measurement.test.ts`, `tests/assembly/measurement.test.ts`
and `tests/pcb/measurement.test.ts`. `node scripts/ui/layout/measurement.mjs`
checks endpoint rows, narrow viewports and camera changes.
