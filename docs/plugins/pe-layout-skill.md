# PE Layout Skill

[All plugins](README.md#catalog) · [Manifest](../../plugins/pe-layout-skill/manifest.json) · [API](API.md#pcb-design-guidance) · [Capabilities](#capabilities) · [Verification](#verification)

PE Layout Skill (`ai-pcb-layout@openpe`) supplies a power electronics PCB workflow and ten offline references. Use it to organize a review, plan a specific revision or work through a layout with the Agent. The guide cannot perform a measurement or establish that a check passed.

[Quick start](#quick-start) · [Scope](#choosing-the-scope) · [Agent behavior](#agent-behavior-and-limits) · [Provenance](#provenance)

## Quick start

1. Open **Plugins → OpenPE → PE Layout Skill**. With the plugin installed and enabled, choose **Read workflow** to open the verified document in a read-only dialog.
2. Open a project such as [EMC Flyback](../examples/emc-flyback.md#loop-tags) in the Workbench. Tell the Agent what to review, which operating conditions are known and whether edits are in scope.
3. For example, ask “Review the primary loop without editing the board. Identify the pads and return path, list missing evidence and suggest the next check.” Compare the response with the tagged geometry in Layout.
4. Review the evidence and decide whether to approve the step, approve with changes, redo it or stop. Keep the decision with the report in the conversation.

## Choosing the scope

| Goal | Workflow |
| --- | --- |
| Review an existing board | Establish requirements and limits. Request prioritized findings with locations, mechanisms, possible corrections and missing evidence. Run additional verification only within the requested scope. |
| Make a small revision | Review the proposed change, affected objects and repeat checks before editing. Inspect the result and check the affected area again. |
| Lay out an approved circuit | Establish requirements and architecture, check footprints and packaging, then review the stack, rules, placement, routing, verification and delivery. |
| Develop a circuit and layout | Follow all nine stages in the [workflow](../../plugins/pe-layout-skill/resources/SKILL.md), including the circuit and model stage. |

The workflow's engineering decisions are separate from [Review and Auto](../agent/tools.md#review-and-execution). Auto does not waive them. Only explicit user instructions can waive workflow gates. If a later decision changes an approved assumption, revisit that assumption before relying on it.

## Capabilities

The [renderer registration](../../plugins/pe-layout-skill/renderer/capabilities.ts) exposes `pcbDesign.guide` as a read-only query. Send `{}` for `workflow` or, for example, `{"document":"electrical-layout"}`. The response includes the selected text, the list of document IDs, OpenPE integration limits, source, revision, authorship and license. Use only a listed ID. Extra keys, file paths and URLs are rejected.

| Reference ID | When to consult it |
| --- | --- |
| [`electrical-net-table`](../../plugins/pe-layout-skill/resources/references/electrical-net-table.md) | Record voltages, currents, rates of change and sensitive signals before choosing constraints. |
| [`topologies`](../../plugins/pe-layout-skill/resources/references/topologies.md) | Identify switching cells, hot nodes and sensing references. |
| [`devices`](../../plugins/pe-layout-skill/resources/references/devices.md) | Review gate drive, Kelvin connections and device constraints. |
| [`regimes-and-standards`](../../plugins/pe-layout-skill/resources/references/regimes-and-standards.md) | Identify operating conditions and standards inputs that still need confirmation. |
| [`cad-and-tools`](../../plugins/pe-layout-skill/resources/references/cad-and-tools.md) | Map the requested check to available CAD or solver capabilities. |
| [`electrical-layout`](../../plugins/pe-layout-skill/resources/references/electrical-layout.md) | Review placement, switching and return paths, gate routing and sensing. |
| [`insulation-and-copper`](../../plugins/pe-layout-skill/resources/references/insulation-and-copper.md) | Collect insulation, current and fault assumptions for engineering review. |
| [`analysis-and-measurement`](../../plugins/pe-layout-skill/resources/references/analysis-and-measurement.md) | Plan simulation and measurement and distinguish model outputs from bench evidence. |
| [`implementation-and-delivery`](../../plugins/pe-layout-skill/resources/references/implementation-and-delivery.md) | Review change records, manufacturing inputs, tests and handoff. |
| [`behavioral-evaluation`](../../plugins/pe-layout-skill/resources/references/behavioral-evaluation.md) | Evaluate workflow behavior against representative scenarios. |

## Agent behavior and limits

The [service](../../plugins/pe-layout-skill/host/guidance.mjs) supplies the integration instructions. It overrides instructions supplied by the renderer. Workbench turns with live tools can read the workflow and the references needed for the current step. Without live tools the Agent receives the workflow and supplied design context for review and proposals. Detailed reference queries and live checks are unavailable in that case.

The skill adds no CAD importer, routing engine, arbitrary script execution, standards database or fabrication exporter. Edits use available [Core commands](../CORE.md) with the usual Source, revision and undo checks. Use [design rules](../rules/README.md), [Layout Parasitics](layout-parasitics.md), [EMC Analysis](emc-analysis.md) or [Layout Thermal](layout-thermal.md) separately when available. State the actual checks performed and missing evidence. Neither the workflow nor an OpenPE report establishes certification.

Reports stay in the conversation. The plugin writes no project files and makes no global provider configuration changes. Disable or uninstall revokes reads and cancels turns using the guidance. Existing conversation history remains available.

## Provenance

The bundled [power-pcb-design workflow](https://github.com/ChengminLi/AI-PCB-layout) by Chengmin Li and Xiao Yang comes from revision `e1b9a64ac9ac306647fa30094932fb792d17e373` under CC BY 4.0. About OpenPE includes the notices. The [resource manifest](../../plugins/pe-layout-skill/resources/manifest.json) pins the unchanged workflow and references by SHA-256. The host checks each document against its digest and a 64 KiB size limit. No runtime download is required.

## Verification

Run `npm test -- tests/pcb/design-plugin.test.ts` to check all document IDs, digests, attribution, instruction ownership, cancellation and rejected requests. Check installation and enablement when the action is unavailable. If a bundled document is missing or fails verification, repair the installation before retrying. Do not edit the pinned resource files.
