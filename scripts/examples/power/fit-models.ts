import assert from 'node:assert/strict';
import { styleSolids } from '../../example-step-style';
import { runModelCadStep } from '../../../server/model-cad-kernel.mjs';

const blocks = new Map([
  ['alps_ec11e_vertical_h20.wrl', 3],
  ['usb_c_hro_type-c-31-m-12.wrl', 3],
  ['maixu_mx126_5.0_02p.wrl', 7],
  ['maixu_mx126_5.0_03p.wrl', 10],
]);

// These four hash-pinned upstream fit drawings contain only vertical prisms.
// Preserve the two 24-sided outlines, original colors and 0.1 inch VRML units.
// No VRML reader, geometry program or executable comes from an opened design.
export async function makeFitModel(name: string, upstream: Buffer) {
  const geo = ['SetFactory("OpenCASCADE");'];
  const colors: string[] = [];
  const shapes = [
    ...upstream
      .toString('utf8')
      .matchAll(/diffuseColor ([\d. ]+)specularColor[^]*?point \[([^\]]+)\]/g),
  ];
  assert.equal(shapes.length, blocks.get(name), name);
  let point = 0;
  for (const [, rgb, points] of shapes) {
    colors.push(
      rgb
        .trim()
        .split(/\s+/)
        .map((v) =>
          Math.round(Number(v) * 255)
            .toString(16)
            .padStart(2, '0'),
        )
        .join(''),
    );
    const vertices = points.split(',').map((p) =>
      p
        .trim()
        .split(/\s+/)
        .map((v) => +(Number(v) * 2.54).toFixed(6)),
    );
    const n = vertices.length / 2;
    assert.ok(n === 4 || n === 24);
    const h = +(vertices[n][2] - vertices[0][2]).toFixed(6);
    assert.ok(h > 0);
    const ids = [];
    for (let i = 0; i < n; i++) {
      const [x, y, z] = vertices[i];
      assert.equal(z, vertices[0][2]);
      assert.deepEqual(vertices[i + n], [x, y, +(z + h).toFixed(6)]);
      ids.push(++point);
      geo.push('Point(' + point + ') = {' + [x, y, z].join(',') + '};');
    }
    // OCC allocates line numbers when extruding. Use its next available IDs.
    geo.push('edges[] = {};');
    for (const [i, id] of ids.entries())
      geo.push('e = newl; Line(e) = {' + id + ',' + ids[(i + 1) % n] + '}; edges[] += {e};');
    geo.push(
      'c = newll; Curve Loop(c) = {edges[]}; s = news; Plane Surface(s) = {c};',
      'Extrude {0,0,' + h + '} { Surface{s}; }',
    );
    point += n;
  }
  geo.push('Save "enclosure.step";', '');
  const source = geo.join('\n');
  const notice =
    'OpenPE contributors 2026 | CERN-OHL-S-2.0 | ' + name + ' fit model | See NOTICE.txt';
  return {
    source: '// ' + notice + '\n' + source,
    bytes: styleSolids(await runModelCadStep(source), colors, notice),
  };
}
