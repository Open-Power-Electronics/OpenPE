# Contributing to OpenPE

## Report an issue

[Open a GitHub issue](https://github.com/Open-Power-Electronics/OpenPE/issues/new) with your operating system, the OpenPE version or commit, how you installed it, and the steps to reproduce the issue. Include a small project you can share when it helps reproduce the problem.

## Submit a change

Code changes currently come from the OpenPE core team. Core developers follow these steps:

1. Set up your checkout with the [development guide](docs/DEVELOPMENT.md).
2. Read the [engineering contract](AGENTS.md) and follow the feature contracts it points to for the area you are changing.
3. Keep each pull request focused. Update the [affected documentation](#maintain-documentation) with the change.
4. Run the checks in [Verification and delivery](AGENTS.md#verification-and-delivery) that apply to your change.
5. Open a pull request against `main`. Explain what changed, which checks you ran and on which hosts, and what still needs verification.

## Maintain documentation

Start with the [documentation index](docs/README.md) and [naming conventions](docs/architecture/repository.md#file-names-and-test-locations). Describe each workflow and its limits in one place. Link to it wherever another topic depends on it. Use English for maintained documentation and UI copy. Keep the [English](README.md) and [Chinese](README.zh-CN.md) project introductions in sync.

Put each feature guide under `docs/<feature>/`. Link new pages from the feature’s `README.md` and make sure readers can reach that index from `docs/README.md`. Keep concrete actions and limitations with the feature. Use the shared indexes to find the owner of cross-cutting rules.

| Change | Update |
| --- | --- |
| Capability, request or result | The feature’s [API reference](docs/API.md) and its transport if the wire format changes |
| Ownership, execution path or supported artifact | [Architecture](docs/ARCHITECTURE.md), the affected feature and the [diagram](assets/architecture.drawio) |
| Shared controls or styling | The owning [design specification](DESIGN.md) |
| Home project or built-in plugin | Its individual guide and the matching [example](docs/examples/README.md#catalog) or [plugin catalog](docs/plugins/README.md#catalog) using the exact display name |

Run `npm run check:docs` to verify navigation, local links, heading anchors, commands, example names and declared plugin operations in both the guide and its linked API section. Inspect changed tables and code samples in rendered Markdown.

## Third-party materials

Record the source and license of third-party files, models, footprints and datasheets. Follow the provenance and notice requirements in [Example maintenance](docs/examples/MAINTENANCE.md) and [Libraries](docs/components/README.md).

## License

OpenPE is licensed under [Apache-2.0](LICENSE). Section 5 of that license governs the terms of contributions submitted for inclusion.
