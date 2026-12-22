import { moduleName } from './blue-pill-step';
import path from 'node:path';
import { modelReferenceKey } from '../lib/example-model-paths';
import { child, children, val, type SExpr } from '../lib/sexpr';
import assert from 'node:assert/strict';
import manifest from '../resources/example-catalog/sources/pfc-boost-stm32/manifest.json';

export const moduleHash = 'e49b64261df4708fa71249b65eb3f3bb7f2da42e0c9ab202289d7504e31a9e10';
// A portable basename can already identify a different pinned model during Save as.
export function pfcModelName(file: string, hash: string) {
  const name = path.basename(file);
  const known = modelReferenceKey(name);
  return known !== name && known !== hash
    ? name.replace(/\.step$/, '-' + hash.slice(0, 8) + '.step')
    : name;
}

// Publish only links actually used on the pinned board. Standard footprints
// keep their KiCad defaults even when an instance carries an additional model.
export function portableModelCatalog(board: SExpr, data: Map<string, string>) {
  const byId = new Map<
    string,
    {
      id: string;
      footprint?: string;
      models: { path: string; offset?: SExpr; scale?: SExpr; rotate?: SExpr }[];
    }
  >();
  const files = new Map<string, { file: string; sha256: string }>();
  const pin = (file: string, sha256: string) => {
    const name = pfcModelName(file, sha256);
    assert.ok(!files.has(name), name);
    files.set(name, { file, sha256 });
  };
  for (const [file, hash] of Object.entries(manifest.models))
    pin('footprints/models/' + file, hash);
  for (const [file, hash] of Object.entries(manifest.files))
    if (file.endsWith('.step')) pin('sources/pfc-boost-stm32/' + file, hash);
  pin('footprints/models/' + moduleName, moduleHash);
  const seen = new Set<string>();
  for (const fp of children(board, 'footprint')) {
    const id = val(fp);
    const footprint = data.get(
      'footprints/pfc-boost-stm32.pretty/' + id.split(':')[1] + '.kicad_mod',
    );
    if (!byId.has(id)) byId.set(id, { id, ...(footprint ? { footprint } : {}), models: [] });
    const entry = byId.get(id)!;
    for (const node of children(fp, 'model')) {
      const link = val(node),
        name = path.basename(link);
      assert.ok(files.has(name) && link === '${KIPRJMOD}/models/' + name, link);
      seen.add(name);
      if (!entry.models.some((m) => m.path === link))
        entry.models.push({
          path: link,
          offset: child(node, 'offset'),
          scale: child(node, 'scale'),
          rotate: child(node, 'rotate'),
        });
    }
  }
  assert.equal(seen.size, files.size);
  return { footprints: [...byId.values()], models: Object.fromEntries(files) };
}
