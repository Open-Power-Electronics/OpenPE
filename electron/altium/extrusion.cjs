// Altium stores drawn package bodies as a planar profile with a minimum
// and maximum elevation. This is a closed, straight-sided STEP solid.
const { number } = require('./records.cjs');
function extrusion(points, lower, upper) {
  if (points.length > 2 && points[0].every((x, j) => x === points.at(-1)[j]))
    points = points.slice(0, -1);
  if (points.length < 3 || points.length > 256 || !(upper > lower)) return null;
  const area = points.reduce((a, [x, y], i) => {
    const [u, v] = points[(i + 1) % points.length];
    return a + x * v - y * u;
  }, 0);
  if (!Number.isFinite(area) || !area) return null;
  if (area < 0) points = [...points].reverse();
  const rows = [];
  const add = (body) => {
    const id = '#' + (rows.length + 1);
    rows.push(id + '=' + body + ';');
    return id;
  };
  const xyz = (values) =>
    values
      .map((value) => {
        const s = number(value);
        return /[.e]/.test(s) ? s : s + '.';
      })
      .join(',');
  const coords = [...points.map((p) => [...p, lower]), ...points.map((p) => [...p, upper])];
  const corners = coords.map((v) => add(`CARTESIAN_POINT('',(${xyz(v)}))`));
  const direction = (v) => add(`DIRECTION('',(${xyz(v)}))`);
  function face(indices, normal, axis) {
    const loop = add(`POLY_LOOP('',(${indices.map((i) => corners[i]).join(',')}))`);
    const bound = add(`FACE_OUTER_BOUND('',${loop},.T.)`);
    const pose = add(
      `AXIS2_PLACEMENT_3D('',${corners[indices[0]]},${direction(normal)},${direction(axis)})`,
    );
    const surface = add(`PLANE('',${pose})`);
    return add(`FACE_SURFACE('',(${bound}),${surface},.T.)`);
  }
  const N = points.length,
    indices = points.map((_, i) => i),
    faces = [
      face([...indices].reverse(), [0, 0, -1], [1, 0, 0]),
      face(
        indices.map((i) => i + N),
        [0, 0, 1],
        [1, 0, 0],
      ),
    ];
  for (const i of indices) {
    const j = (i + 1) % N,
      dx = points[j][0] - points[i][0],
      dy = points[j][1] - points[i][1],
      len = Math.hypot(dx, dy);
    if (len < 0.000001) return null;
    faces.push(face([i, j, j + N, i + N], [dy / len, -dx / len, 0], [dx / len, dy / len, 0]));
  }
  const shell = add(`CLOSED_SHELL('',(${faces.join(',')}))`);
  const body = add(`FACETED_BREP('AD extrusion',${shell})`);
  const mm = add('(LENGTH_UNIT() NAMED_UNIT(*) SI_UNIT(.MILLI.,.METRE.))');
  const rad = add('(NAMED_UNIT(*) PLANE_ANGLE_UNIT() SI_UNIT($,.RADIAN.))');
  const sr = add('(NAMED_UNIT(*) SI_UNIT($,.STERADIAN.) SOLID_ANGLE_UNIT())');
  const context = add(
    `(GEOMETRIC_REPRESENTATION_CONTEXT(3) GLOBAL_UNIT_ASSIGNED_CONTEXT((${mm},${rad},${sr})) REPRESENTATION_CONTEXT('','3D'))`,
  );
  const shape = add(`FACETED_BREP_SHAPE_REPRESENTATION('',(${body}),${context})`);
  const app = add("APPLICATION_CONTEXT('automotive design')");
  const productContext = add(`PRODUCT_CONTEXT('',${app},'mechanical')`);
  const product = add(`PRODUCT('AD','Extrusion','',(${productContext}))`);
  const formation = add(`PRODUCT_DEFINITION_FORMATION('','',${product})`);
  const definition = add(`PRODUCT_DEFINITION_CONTEXT('',${app},'design')`);
  const part = add(`PRODUCT_DEFINITION('','',${formation},${definition})`);
  const link = add(`PRODUCT_DEFINITION_SHAPE('','',${part})`);
  add(`SHAPE_DEFINITION_REPRESENTATION(${link},${shape})`);
  return Buffer.from(`ISO-10303-21;
HEADER;
FILE_DESCRIPTION(('AD extruded component body'),'2;1');
FILE_NAME('body.step','',('OpenPE'),('OpenPE'),'OpenPE','OpenPE','');
FILE_SCHEMA(('AUTOMOTIVE_DESIGN'));
ENDSEC;
DATA;
${rows.join('\n')}
ENDSEC;
END-ISO-10303-21;
`);
}
module.exports = { extrusion };
