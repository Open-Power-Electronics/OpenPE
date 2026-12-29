# Browser development preview

[Documentation](../README.md) · [API reference](../API.md)

Use this transport for local renderer development. The [Electron bridge](electron.md) is available only in the desktop app.

[Bootstrap and CAD preview](#bootstrap-and-cad-preview) · [Library access](#library-access) · [Plugin proxy](#plugin-proxy)

Next.js development serves a same-origin geometry and bundled-plugin proxy at `/api/browser-preview/*`. Its private host binds an ephemeral `127.0.0.1` port and accepts only the exact `http://127.0.0.1:3000` renderer Origin, `Sec-Fetch-Site: same-origin` and `X-OpenPE-Browser: preview`. Foreign/missing origins, foreign hosts and preflights fail without CORS headers. Bootstrap, catalog and preview responses use `Cache-Control: no-store`; SPICE streams use the transient endpoint's no-cache policy.

## Bootstrap and CAD preview

| Route | Request | Result |
| --- | --- | --- |
| `POST /api/browser-preview/session` | Empty JSON object, at most 1 KiB | `{token:string}`; a 64-hex process-local preview token, retained only in page memory. |
| `POST /api/browser-preview/cad` | `{object:ModelCadObject}`, at most 512 KiB, plus `X-OpenPE-Token` | The existing `{shapeKey,meshes}` CAD result, using the same canonical validation, fixed kernel, cache and cancellation as desktop. |

Authenticated `POST /api/browser-preview/fcstd` accepts exactly `{model:ModelCAD}`
up to 1 MiB and returns the checked binary Assembly archive with content type
`application/x-extension-fcstd`. Authenticated `POST /api/browser-preview/read-fcstd`
takes one `application/octet-stream` file up to 32,000,000 bytes. It returns
the verified, read-only Assembly XML as `application/xml`. Neither endpoint
accepts a path. They share one in-flight slot. Invalid bodies return 400,
oversized requests 413, unsupported data 422 and concurrent requests 429.
Requests abort on disconnect.

## Library access

Authenticated `POST /api/browser-preview/footprint` accepts exactly `{id:string}` and returns the existing bounded footprint detail. `POST /api/browser-preview/model` accepts exactly `{id:string,index:number}` and returns the existing `{meshes,model}` library preview. IDs are nonempty and at most 256 characters; model indices are integers 0–99, matching the desktop preview range. Both request bodies are limited to 1 KiB. Only fixed bundled example identities and official KiCad library IDs/model indices resolve resources.

The browser library service reads prepared resources without downloads or cache writes; project paths, native grants, model imports and model-copy routes are unavailable. CAD and component previews share a serial STEP parse queue and one bounded parser pool. The token grants only the listed development endpoints. Disconnect aborts preparation. Expired tokens fail visibly and are reacquired on the next explicit retry; failed bootstrap remains retryable.

The endpoints exist only in development; packaged static builds retain Electron IPC/service startup.

Authenticated `POST /api/browser-preview/price` uses the [shared price request and result](http.md#libraries-datasheets-and-cad).
Authenticated `POST /api/browser-preview/datasheet` uses the
[shared datasheet request and result](http.md#catalog-pdf-viewer-requests)
and supports [measured transfers](http.md#library-preview-progress).

## Plugin proxy

Authenticated `POST /api/browser-preview/plugin/:action` uses the [fixed action list](../../server/browser-previews.mjs). `catalog`, `guide`, `spice-status`, `pulsim-status`, `thermal-status` and
`provider-list` require an empty JSON object. `guide` accepts the optional
`document` query. `provider-list` accepts the existing provider and refresh
query. `change` and `provider-change` use the existing bundled and provider
lifecycle schemas. These bodies are capped at 1 KiB. `spice-run`, `pulsim-run` and
`thermal-run` accept the corresponding desktop schemas with `fileId` excluded
and the project request body limit. They share
existing validation, cancellation, lifecycle gates and output formats. Solver
result publication, restoration, SPICE heat import, Agent chat and native file
grants are unavailable through this proxy.
