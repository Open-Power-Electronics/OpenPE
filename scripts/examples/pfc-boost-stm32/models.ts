import { moduleName } from '../../pfc-module-step';
import path from 'node:path';
import { portableModelName } from '../shared/model-name';
import { child, children, val, type SExpr } from '../../../lib/kicad/sexpr';
import assert from 'node:assert/strict';
import manifest from '../../../resources/example-catalog/sources/pfc-boost-stm32/manifest.json';

export const moduleHash = 'e32cfcfc13a0bb3564dc4a31c7c7ca2ff4fb9f636758d591551df2fe41b0a0b8';
// Publish only links actually used on the pinned board. Standard footprints
// keep their KiCad defaults even when an instance carries an additional model.
export function portableModelCatalog(
  board: SExpr,
  data: Map<string, string>,
  fits: Map<string, string>,
) {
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
    const name = portableModelName(file, sha256);
    assert.ok(!files.has(name), name);
    files.set(name, { file, sha256 });
  };
  for (const [file, hash] of Object.entries(manifest.models))
    if (
      ![
        'Resistor_THT.3dshapes/R_Axial_Power_L38.0mm_W6.4mm_P45.72mm.step',
        'Relay_THT.3dshapes/Relay_SPDT_SANYOU_SRD_Series_Form_C.step',
      ].includes(file)
    )
      pin('footprints/models/' + file, hash);
  for (const [file, hash] of fits) pin('footprints/models/' + file, hash);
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
