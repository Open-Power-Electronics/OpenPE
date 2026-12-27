# Regression fixtures

Paths below are relative to this directory. See the [verification index](../../docs/ARCHITECTURE.md#verification)
to choose a check and [development commands](../../docs/DEVELOPMENT.md#checks-and-generation)
to run it.

## Projects and geometry

Tests read [native projects](../../docs/EXAMPLES.md#original-project-directories-and-portable-assets)
directly from `examples/`. Writable checks use isolated copies. Keep independent
test expectations separate from [generated Home data](../../docs/EXAMPLES.md#thumbnail-and-project-data).

For a writable fixture, `await temporaryDirectory(t, 'name')` from
[`temporary-directory.ts`](temporary-directory.ts) creates a unique directory
and registers its removal on the current test, including assertion failures.
Stop children and await service shutdown in the test's `finally` block before
the cleanup hook runs.

<!-- prettier-ignore -->
| Input | Coverage |
| --- | --- |
| [Home baseline](home-baseline.json) | Reviewed file contents, model paths, conversion provenance, XML netlists and applicable SPICE decks and defaults |
| [Schematic hierarchy](schematic-hierarchy/README.md) | Native nested sheets for discovery, pin editing, netlist export and drawing |
| [Track drag cases](emc-track-drag-kicad10.json) and [source board](emc-track-drag-kicad10-source.kicad_pcb) | KiCad 10.0.1 reference geometry for track movement and point picking |
| [PCB point queries](pcb-point-queries.ts) | Exhaustive selection oracle and interleaved points from the native EMC Flyback board |
| [RC circuit](../../lib/project-example.ts) | Small in-memory project for document and PCB tests, also serialized by [browser fixtures](../../scripts/format-test-project.mjs) |
| [Switching stage](switching-stage.ts) | Ideal high-side Buck for compiler, timing, heat and opt-in solver checks |
| [Two-unit symbol](two-unit-symbol.ts) | Distinct schematic targets for Agent references and applied changes |
| [Model parameters](model-parameters.ts) | LM2598 copies for field editing and presentation checks |

## Agent and plugin fixtures

These fixtures exercise local protocols with synthetic processes or mocked services.
Real provider and solver checks require separate opt-in.

<!-- prettier-ignore -->
| Input | Coverage |
| --- | --- |
| [Annotation builder](annotation.ts), [question CLI](agent-question-cli.mjs), [datasheet CLI](agent-datasheet-cli.mjs) | Attachments, question delivery and reviewed PDF pages |
| [Agent CLI](agent-cli.mjs), [plugin CLI](plugin-cli.mjs), [plugin toggle](plugin-toggle.mjs) | Provider discovery, plugin changes and cancellation |
| [Codex tools](agent-capability-cli.mjs), [Claude tools](agent-capability-claude-cli.mjs) | Scoped query, execute and observe calls |
| [Codex sessions](agent-codex-native-cli.mjs), [Claude sessions](agent-claude-native-cli.mjs) | Native conversation continuation |
| [DeepSeek ACP](agent-acp-cli.mjs), [Pi RPC](agent-pi-cli.mjs), [Antigravity ACP](antigravity-acp.mjs) | Provider-specific model discovery, process reuse, credential rotation, tool restrictions and cancellation |
| [Workbench plugins](workbench-plugins.ts) | Bundled plugin catalog for renderer capability tests |
