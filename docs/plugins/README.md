# OpenPE plugins

[Documentation](../README.md)

Open **Plugins** from the navigation rail to find a feature, inspect its details or change its installed and enabled state. Return to the project to use the feature. [Local JavaScript packages](SDK.md) require desktop approval. [Provider plugins](MAINTENANCE.md#provider-discovery-and-management) follow the capabilities of their own tools.

[Catalog](#catalog) · [Combining analyses](#combining-analyses) · [Plugin management](#enable-and-manage-plugins) · [Files and results](#project-files-and-results) · [Local plugin SDK](SDK.md) · [Maintenance](MAINTENANCE.md)

**Feature reference** · [Controls](CONTROLS.md) · [Plugin API](API.md) · [Simulation API](SIMULATION-API.md) · [Layout analysis API](ANALYSIS-API.md) · [Service and results](SERVICE.md)

## Catalog

### Built-in plugins

Choose a guide by the name shown in the editor. The catalog ID identifies the plugin in the API. For saved files, use the [project data directory](MAINTENANCE.md#project-data-directories) listed for that plugin.

| Plugin guide | Catalog ID | Where to start | Result |
| --- | --- | --- | --- |
| [SPICE](spice-simulation.md) | `spice-simulation@openpe` | Schematic toolbar and component Properties | Transient waveforms, probe readings and supported loss estimates |
| [Pulsim](power-simulation.md) | `power-simulation@openpe` | Schematic toolbar and component Properties | Sampled controls, switching waveforms and measurements |
| [Layout Thermal](layout-thermal.md) | `pcb-thermal@openpe` | Layout toolbar | Board temperature map, probes and image export |
| [Layout Parasitics](layout-parasitics.md) | `layout-parasitics@openpe` | Layout toolbar | Copper R/L networks, terminal and tag measurements, optional schematic import |
| [Power Integrity](power-integrity.md) | `power-integrity@openpe` | Layout toolbar | DC load voltage, copper losses, voltage and current density maps |
| [EMC Analysis](emc-analysis.md) | `emc-analysis@openpe` | Layout toolbar | Geometric findings, review notes, exceptions and HTML or JSON reports |
| [PE Layout Skill](pe-layout-skill.md) | `ai-pcb-layout@openpe` | Plugin details and Workbench Agent | Verified workflow and ten offline references |

## Combining analyses

- For [Layout Thermal](layout-thermal.md#spice-heat-inputs), start with a matching completed SPICE transient. Both compact and full records can supply a verified heat summary. Review the included and omitted losses. Use Manual for a separate set of prescribed heat inputs.
- For [Power Integrity](power-integrity.md#import-from-spice), select **Keep full waveforms** in SPICE before the run. Review the current direction and select a steady interval before importing loads. A compact record requires a new run.
- Use [Layout Parasitics](layout-parasitics.md#importing-a-copper-network-into-schematic) to inspect or import a copper network. Import creates a new schematic sheet in one undoable edit.
- Use [PE Layout Skill](pe-layout-skill.md) to plan a review. Record geometric findings and manual evidence separately in [EMC Analysis](emc-analysis.md).

## Enable and manage plugins

Built-in plugins start installed and enabled. Use **Plugins → OpenPE** to restore an uninstalled feature or enable a disabled one. Disabling a plugin cancels its active work. Uninstall requires confirmation and leaves project files and completed analysis records in place.

| Plugin source | Available actions |
| --- | --- |
| OpenPE | Install, enable, disable or uninstall a packaged feature. If its control is missing, check its state and open the editor listed in the catalog. |
| Local JavaScript file | Use **Install plugin from file** on desktop. Review the requested permissions before approval. Try the [Project Summary example](SDK.md#install-a-local-plugin). |
| Agent provider | Check [provider support](MAINTENANCE.md#provider-discovery-and-management) for the available controls. DeepSeek Harness and Pi show configured packages. Antigravity appears in Agents only. |

[Raw KiCad mode](../agent/README.md#raw-kicad-chat) suspends plugin operations. Return to the Workbench to use them.

## Project files and results

On desktop, [save the project](../projects/save.md#saving-a-native-project) before running SPICE, Pulsim or Layout Thermal. Their completed records stay in [plugin data directories](MAINTENANCE.md#project-data-directories) outside the design and undo history. Reopening checks for compatible saved results. Browser development retains results in the current session.

Power Integrity and Layout Parasitics keep analysis results in the editor session. An explicit [parasitics import](layout-parasitics.md#importing-a-copper-network-into-schematic) adds an editable sheet. [EMC Analysis](emc-analysis.md#manual-review-exceptions-and-reports) keeps decisions in the panel session, so export a report before closing. PE Layout Skill keeps review notes in the conversation.

See [plugin implementation and maintenance](MAINTENANCE.md) for registration, lifecycle, service boundaries and tests.
