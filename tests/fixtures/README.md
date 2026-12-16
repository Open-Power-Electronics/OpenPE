# Regression fixtures

The [example catalog](../../docs/EXAMPLES.md#catalog) lists the native Home
projects. This index covers inputs shared by regression checks.

| Location                                                      | Purpose and source                                                                               | Generation and checks                                                                                            |
| ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------- |
| `reference/`                                                  | Derived private snapshots of the nine native Home reference projects                             | Regenerate with `npm run examples`                                                                               |
| [Schematic hierarchy](schematic-hierarchy/README.md)          | Native project with wired nested sheets                                                          | Discovery, netlist export and isolated schematic browser checks                                                  |
| `lib/project-example.ts`                                      | Small programmatic RC project for document/PCB format tests; no separate native example files    | Imported by unit tests; `scripts/format-test-project.mjs` exposes serialized fixtures to isolated browser checks |
| `switching-stage.ts`                                          | Programmatic ideal high-side Buck for bounded compiler, timing and heat tests                    | SPICE unit checks and explicitly opted-in native solver checks                                                   |
| `model-parameters.ts`                                         | Parameterized copies of the current LM2598 Home project for field editing and presentation tests | Unit tests and isolated browser checks; no independent example catalog                                           |
| `annotation.ts`                                               | Test-only Agent annotation builder                                                               | Annotation and capability checks                                                                                 |
| `pcb-point-queries.ts`                                        | Exhaustive PCB point-selection oracle and interleaved EMC Flyback point shards                   | PCB point-index tests; reads the generated EMC snapshot without changing it                                      |
| `agent-cli.mjs`, `plugin-cli.mjs`, `plugin-toggle.mjs`        | Mock CLI processes for provider, plugin and cancellation tests                                   | Isolated synthetic processes, not real provider verification                                                     |
| `agent-capability-cli.mjs`, `agent-capability-claude-cli.mjs` | Codex dynamic-tool and Claude scoped-MCP protocol mocks                                          | Scoped query/execute/observe transport tests                                                                     |
| `antigravity-acp.mjs` | Synthetic Antigravity ACP process | Custom agent isolation, per-model thinking levels, scoped MCP configuration and cancellation |
| `agent-pi-cli.mjs`, `agent-acp-cli.mjs`                       | Synthetic Pi RPC and DeepSeek ACP processes                                                      | Scoped tools, model metadata and cancellation tests                                                              |

See [example regeneration](../../docs/EXAMPLES.md#regeneration-and-resource-preparation)
for snapshot generation and [development checks](../../docs/DEVELOPMENT.md#checks-and-generation)
for running tests.
