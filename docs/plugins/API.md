# Plugin API

[Documentation](../README.md) · [Plugins](README.md) · [API reference](../API.md)

Registration follows the [plugin lifecycle](MAINTENANCE.md). Use [simulation capabilities](SIMULATION-API.md) for SPICE and Pulsim, [board analysis capabilities](ANALYSIS-API.md) for Layout studies and [the analysis service](SERVICE.md) for HTTP payloads and result streams.

[Manifests and desktop installation](#manifests-and-desktop-installation) · [Catalog and lifecycle commands](#catalog-and-lifecycle-commands) · [PCB design guidance](#pcb-design-guidance)

## Manifests and desktop installation

[`api/plugins.ts`](../../api/plugins.ts) defines version-1 manifests and command
contributions. Catalog entries can include `runtime`, `projectDirectory`, `permissions`, `contributes`
and an installed package `sha256`. Local commands register as plugin-owned
read-only queries under `extension.<publisher>.<name>.<command>`, with declared
input schemas. [SDK and execution limits](SDK.md)

`window.openpe.installPlugin()` takes no arguments. A trusted main-frame IPC
opens the native package picker and approval; it returns `{id}` or `null` and
never exposes source paths. It is absent from Agent capabilities. The internal
authenticated `POST /api/runtime-plugins/run` accepts exactly
`{id,command,input,context,sha256}` (12 MiB maximum), validates installed state,
hash, command/schema and project-read permission, and returns bounded JSON.
Closing the request, disabling/uninstalling or service shutdown cancels its
worker. No HTTP installation/upload endpoint exists.

## Catalog and lifecycle commands

Owner is `host`; level is absent. List is a query with mutation `false`; change is a command with mutation `external` and optional review.

| ID | Input | Result and behaviour |
| --- | --- | --- |
| `workbench.plugins.list` | `{refresh?:boolean}` | Confirmed `WorkbenchPluginCatalog`; shared cache lasts five minutes. |
| `workbench.plugins.change` | `{action:PluginAction, id:WorkbenchPluginId}` | Updated `WorkbenchPluginCatalog`; reconciles lifecycle across mounted projects. |
| `provider.plugins.list` | `{provider:PluginProviderId, refresh?:boolean}` | Provider catalog with `plugins`, `controlsVersion`, `browse`, `marketplaces`, `actions`, `warning` and optional `updatedAt`. |
| `provider.plugins.change` | `{provider:'codex'/'claude', action:PluginAction, id:string}` | `{ok:true}` after a supported provider action succeeds. |

`PluginProviderId` is `codex`, `claude`, `deepseek` or `pi`. The two
read-only inventories use `installed: true` for listed configurations,
`enabled: null`, `managed: true` and an empty `actions` list. Their IDs
identify display rows and carry no mutation authority.

```ts
type PluginAction = 'install' | 'uninstall' | 'enable' | 'disable';
type WorkbenchPluginId = string; // name@publisher from the confirmed catalog
type WorkbenchPluginCatalog = {
  controlsVersion: 1;
  plugins: {
    id: string;
    scope: string;
    name: string;
    marketplace: string;
    description: string;
    version: string;
    installed: boolean;
    origin: 'agent' | 'openpe' | 'unknown';
    enabled: boolean | null;
    managed: boolean;
    icon?: string;
    detail?: string;
    category?: string;
    author?: string;
    capabilities?: string[];
  }[];
  browse: boolean;
  actions: PluginAction[];
  warning: string;
  updatedAt: number;
};
```

Bundled SPICE installation activates packaged resources. Provider management additionally checks CLI capabilities, qualified plugin identities and confirmed state; a syntactically valid capability input alone does not authorize an operation. These catalogs/lifecycles remain separate from project data and recovery. See [Plugins](README.md).

## PCB design guidance

`pcbDesign.guide` is a read-only query owned by plugin `ai-pcb-layout@openpe`, with no Core level or mutation. Input is `{document?:string}` with no extra keys. The enum is `workflow` (default), `analysis-and-measurement`, `behavioral-evaluation`, `cad-and-tools`, `devices`, `electrical-layout`, `electrical-net-table`, `implementation-and-delivery`, `insulation-and-copper`, `regimes-and-standards`, `topologies`.

The result is `{document,source,revision,license,attribution,documents:string[],integration,text}`. `text` is the unchanged pinned upstream document; `integration` bounds its use to currently advertised OpenPE tools and review gates. Each UTF-8 document is bounded to 64 KiB and SHA-256 verified. Availability follows confirmed plugin state, independently rechecked by the service. Disable/uninstall aborts outstanding reads and Agent turns containing injected guidance. No project, undo, native Source or recovery writes occur. See [PE Layout Skill](pe-layout-skill.md).
