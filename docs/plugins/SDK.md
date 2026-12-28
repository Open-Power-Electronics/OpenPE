# Local plugin SDK and runtime

[All plugins](README.md#catalog) · [Project Summary package](project-summary.openpe-plugin) · [Manifest types](../../api/plugins.ts) · [Host and IPC contract](API.md)

A local plugin contributes read-only JavaScript commands to an open desktop project. Each command consumes declared JSON input and returns JSON. It can request a snapshot of the current project. For features that require a native solver, editor controls or design edits, see the [built-in plugin structure](MAINTENANCE.md#built-in-plugin-structure).

## Install a local plugin

1. Open a project in the desktop Workbench. Choose **Plugins → Install plugin from file** and select the [Project Summary package](project-summary.openpe-plugin).
2. Review the author, version and `project.read` permission in the native confirmation. Approve only a package you trust. Cancelling leaves the installed catalog unchanged.
3. Open **Project Summary** in Plugins, choose **Summarize project** and enter `{"includeReferences":true}` under **Inputs (JSON)**. Select **Run**.
4. Inspect the returned project name, component count and references. With `{}` the example omits the references. Close the command dialog to cancel a running request.

For the [integration test](../../tests/plugins/runtime-integration.test.ts) project named `Origin` with one component, the result is

```json
{ "name": "Origin", "components": 1, "references": ["R2"] }
```

The example counts entries in `project.schematic.components`. It does not traverse a hierarchy or compute a bill of materials. Available commands also appear as queries in the originating project's [capability catalog](../api/contract.md#host-methods). Installation requires a native picker and approval. The renderer and Agent cannot upload or install code. Browser development uses the [bundled catalog](README.md#built-in-plugins).

## Package format

Use one regular UTF-8 JSON file with the `.openpe-plugin` extension. The four top-level fields are `format` (the string `openpe-plugin`), `version` (the number `1`), `manifest` and `source` (a nonempty JavaScript string). See the [complete package](project-summary.openpe-plugin). The entry name identifies that string inside the package.

| Manifest fields | Contract |
| --- | --- |
| `apiVersion`, `runtime`, `entry` | Use `1`, `"javascript"` and `"main.js"`. |
| `id` | Use `name@publisher`. Each part starts with a lowercase ASCII letter and contains up to 64 lowercase letters, digits or hyphens. Built-in IDs are reserved. |
| `name`, `author`, `description`, `version` | Required display strings. Use a numeric three-part version with an optional prerelease suffix. |
| `detail`, `category`, `capabilities` | Optional display text, category and up to 32 descriptive labels. Labels grant no permissions. |
| `permissions` | Use `[]` for inputs only or `["project.read"]` for the current project at invocation. |
| `contributes.commands` | Declare 1–32 uniquely identified commands. Each needs `id`, `name`, `description`, `inputSchema` and `handler`. |

The [manifest validator](../../plugins/runtime/manifest.mjs) rejects unknown fields, unsupported versions, undeclared runtime types and a local `projectDirectory`. The host derives a package's identity from its qualified ID. It grants no storage access.

### Commands and inputs

Form the ID as `extension.<publisher>.<name>.<command>`, replacing hyphens in the publisher and name with underscores. Start the command suffix and handler name with a lowercase letter, then use ASCII letters or digits. For the sample the ID is `extension.openpe_community.project_summary.summarize` and the handler is `summarize`.

Use the [capability schema subset](../../api/capability-schema.ts) for `inputSchema`. The local validator additionally rejects `pattern` anywhere in the schema. Define the allowed fields and set `additionalProperties` to `false` to reject misspelled options. Unsupported keywords fail validation at installation. The host checks input again on every call.

### Handlers and permissions

Call `registerPlugin` with named synchronous functions. With `[]`, `context` is `null`. With `project.read`, the [per-project client](../../plugins/runtime/client.ts) queries `project.get` at invocation and passes `{ project }`. This simplified handler shows how to read the name without changing the design.

```js
registerPlugin({
  summarize(input, context) {
    return { name: context.project.project.name };
  },
});
```

Use this form only with `project.read`. Return a JSON value with finite numbers. The [sandbox](../../plugins/runtime/sandbox-worker.mjs) rejects missing handlers, promises, functions, symbols, big integers and nonfinite numbers. Every call starts a fresh QuickJS WebAssembly context in its own worker. No Node or browser objects, filesystem, network, npm modules, custom HTML, service credentials or other project handles are available.

## Limits and failure handling

| Resource | Bound |
| --- | --- |
| Package and source | 4 MiB regular package file, 1 MiB JavaScript source |
| Schema | 65,536 serialized JavaScript string units, 4,096 visited nodes and depth 16 in the local schema precheck |
| Input and result | 12 MiB combined input and context, with a separate 12 MiB HTTP body limit including the envelope. Result up to 2 MiB. |
| QuickJS | 32 MiB heap, 512 KiB stack, 2 s execution budget and a 5 s worker deadline |
| Concurrency | Four running commands per plugin, eight across the host |
| Local installation | Up to 256 entries in application plugin storage |

- **No command button.** Open a Workbench project and confirm that the package is installed and enabled. A disabled or uninstalled plugin cannot start new work.
- **Invalid input or execution error.** Check the JSON against the schema and the handler name against the manifest. Reduce the input or output if it exceeds the limits. A failed query makes no design change.
- **Busy or cancelled.** Let other calls finish and run again. Disable, uninstall, project closure, a closed request or service shutdown cancels owned workers.
- **Package changed.** Refresh Plugins. The host checks the installed SHA-256 against the reviewed package identity. The hash identifies content and cannot authenticate a publisher.

## Storage and replacement

The [host](../../plugins/runtime/host.mjs) writes the validated package, enabled flag and digest to `plugins/<id>/package.json` under application data. This is separate from the [project files](../projects/README.md#project-files). Disable retains the package. Confirm Uninstall to remove it. To replace or reinstall it, select a package again and review its permissions. Links, malformed records and unknown files block unsafe operations and preserve the original files.

## Verification

Run `npm test -- tests/plugins/runtime.test.ts tests/plugins/runtime-integration.test.ts` for validation, isolated execution, the approval flow with fixtures, scoped discovery and cancellation. The [desktop UI check](../../scripts/ui/workspace/plugins.mjs) covers the command dialog with mocks and requires [explicit opt-in](../../AGENTS.md#verification-and-delivery). Test doubles cannot establish a real install or provider state.
