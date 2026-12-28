# Regression fixtures

Paths below are relative to this directory. See the [verification index](../../docs/development/verification.md)
to choose a check and [development commands](../../docs/development/checks.md)
to run it.

## Projects and geometry

Tests read [native projects](../../docs/examples/MAINTENANCE.md#original-project-directories-and-portable-assets)
directly from `examples/`. Writable checks use isolated copies. Keep independent
test expectations separate from [generated Home data](../../docs/examples/MAINTENANCE.md#thumbnail-and-project-data).

For a writable fixture, `await temporaryDirectory(t, 'name')` from
[`temporary-directory.ts`](temporary-directory.ts) creates a unique directory
and registers its removal on the current test, including assertion failures.
Stop children and await service shutdown in the test's `finally` block before
the cleanup hook runs.

<!-- prettier-ignore -->
| Input | Coverage |
| --- | --- |
| [Schematic connections](schematic-connections.ts) | Pin-aligned ports and wire segments for drag, label and deletion checks |
| [OpenPE kernel](kernel.ts) | Compiles the local module once per test file. Each suite controls its own installation and reference checks. |
| [Seeded random numbers](seeded-random.ts) | Repeatable PCB refill and footprint motion cases |
| [Instrumentation](instrumentation.ts) | `withStableIds` repeats a UUID sequence for native byte comparisons without retaining call records. `countCosines` measures synchronous pin geometry work. Both replace global functions temporarily. Run these checks individually. |
| [Home baseline](home-baseline.json) | Reviewed file contents, model paths, conversion provenance, XML netlists and applicable SPICE decks and defaults |
| [Home schematics](home-schematic.ts) | Fitted component selection, sheet edits and connector row spacing |
| [Power examples](power-examples.ts) | Expected native filenames, component lookup across sheets, circuits and SPICE decks |
| [Schematic hierarchy](schematic-hierarchy/README.md) | Native nested sheets for discovery, pin editing, netlist export and drawing |
| [Altium ASCII](altium.mjs) | Synthetic schematic and board records for conversion and desktop import |
| [Manufacturing board](manufacturing.ts) | An in-memory board with pads, drilled holes and an outline for export checks |
| [Copper fill](copper-fill.ts) | Rectangles, a ground zone crossed by a signal track, and independent point checks for saved copper and holes |
| [Track movement](track-drag.ts) | A two-net board, tracks and connected selection for segment and joint movement |
| [Track drag cases](emc-track-drag-kicad10.json) and [source board](emc-track-drag-kicad10-source.kicad_pcb) | KiCad 10.0.1 reference geometry for track movement and point picking |
| [PCB point queries](pcb-point-queries.ts) | Exhaustive selection oracle and interleaved points from the native EMC Flyback board |
| [RC circuit](../../lib/project/example.ts) | Small in-memory project for document and PCB tests, also serialized by [browser fixtures](../../scripts/test-support/project-source.mjs) |
| [Switching stage](switching-stage.ts) | Ideal high-side Buck for compiler, timing, heat and opt-in solver checks |
| [Pulsim circuits](pulsim.ts) | Native networks for the schematic compiler and controller checks |
| [Two-unit symbol](two-unit-symbol.ts) | Distinct schematic targets for Agent references and applied changes |
| [Model parameters](model-parameters.ts) | LM2598 copies for field editing and presentation checks. The [fixture loader](../../scripts/test-support/project-source.mjs) prepares DC and PULSE sources in Node before browser checks. |
| [HQ product catalog](hq-product.ts) | Synthetic category, listing, price and product detail responses |

## Agent and plugin fixtures

These fixtures exercise local protocols with synthetic processes or mocked services.
Real provider and solver checks require separate opt-in.

<!-- prettier-ignore -->
| Input | Coverage |
| --- | --- |
| [Annotation builder](annotation.ts), [question CLI](agent-question-cli.mjs), [datasheet CLI](agent-datasheet-cli.mjs) | Attachments, question delivery and reviewed PDF pages |
| [Project folder](project-folder.ts), [Office documents](office-files.ts) | Scoped file reads, searches and document text extraction |
| [Agent CLI](agent-cli.mjs), [plugin CLI](plugin-cli.mjs), [plugin toggle](plugin-toggle.mjs) | Provider discovery, plugin changes and cancellation |
| [Codex tools](agent-capability-cli.mjs), [Claude tools](agent-capability-claude-cli.mjs) | Scoped query, execute and observe calls |
| [Codex sessions](agent-codex-native-cli.mjs), [Claude sessions](agent-claude-native-cli.mjs) | Native conversation continuation |
| [DeepSeek ACP](agent-acp-cli.mjs), [Pi RPC](agent-pi-cli.mjs), [Antigravity ACP](antigravity-acp.mjs) | Provider-specific model discovery, process reuse, credential rotation, tool restrictions and cancellation |
| [Workbench plugins](workbench-plugins.ts) | Bundled plugin catalog for renderer capability tests |
