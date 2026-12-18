import {
  modelCadColor,
  modelCadShape,
  validateModelCad,
  type ModelCadShape,
  type ModelCadVector,
} from './model-cad';

const fail = (message: string): never => {
  throw new Error(`OpenSCAD export: ${message}`);
};

const number = (value: number) => String(value);
const list = (values: readonly number[]) => `[${values.map(number).join(', ')}]`;
const indent = (lines: readonly string[]) => lines.map((line) => '  ' + line);
const nest = (statement: string, body: readonly string[]) => [statement, ...indent(body)];

function posed(position: ModelCadVector, rotation: ModelCadVector, body: string[]) {
  // Intrinsic XYZ (Rx * Ry * Rz): the innermost local Z rotation applies first.
  for (const [axis, angle] of [
    [2, rotation.z],
    [1, rotation.y],
    [0, rotation.x],
  ] as const)
    if (angle !== 0)
      body = nest(`rotate(${list([0, 1, 2].map((index) => (index === axis ? angle : 0)))})`, body);
  return position.x !== 0 || position.y !== 0 || position.z !== 0
    ? nest(`translate(${list([position.x, position.y, position.z])})`, body)
    : body;
}

function solid(shape: ModelCadShape, name: string): string[] {
  if (shape.finishes) return fail(`${name} has finished result edges, which OpenSCAD cannot represent.`);
  const { size, edgeTreatment } = shape;
  if (edgeTreatment) {
    const { distanceMm: r, edges, kind } = edgeTreatment;
    const z = size.z / 2;
    // Two parallel bends. The web above the tangent and the two rollers have
    // the same Y extent, so their convex hull is the rounded XZ section.
    if (
      kind === 'fillet' &&
      shape.kind === 'box' &&
      edges.length === 2 &&
      edges.includes('profile:bottom:1') &&
      edges.includes('profile:bottom:3')
    )
      return [
        'hull() {',
        `  translate([0, 0, ${r / 2}]) cube(${list([size.x, size.y, size.z - r])}, center = true);`,
        ...[-1, 1].map(
          (sign) =>
            `  translate(${list([sign * (size.x / 2 - r), 0, r - z])}) rotate([90, 0, 0]) cylinder(h = ${size.y}, r = ${r}, center = true);`,
        ),
        '}',
      ];
    if (
      kind === 'fillet' &&
      shape.kind === 'cylinder' &&
      edges.length === 1 &&
      edges[0] === 'profile:top:0'
    ) {
      const radius = size.x / 2;
      const arc = Array.from({ length: 25 }, (_, i) => {
        const angle = (i * Math.PI) / 48;
        return list([radius - r + r * Math.cos(angle), z - r + r * Math.sin(angle)]);
      });
      return [
        'rotate_extrude()',
        '  polygon([' +
          [list([0, -z]), list([radius, -z]), ...arc, list([0, z])].join(', ') +
          ']);',
      ];
    }
    return fail(`${name} has chamfered or filleted edges, which OpenSCAD cannot represent.`);
  }
  let body: string[];
  if (shape.kind === 'box') body = [`cube(${list([size.x, size.y, size.z])}, center = true);`];
  else if (shape.topDiameterMm !== undefined)
    body = [`cylinder(h = ${size.z}, d1 = ${size.x}, d2 = ${shape.topDiameterMm}, center = true);`];
  else if (shape.kind === 'cone')
    body = [`cylinder(h = ${number(size.z)}, d1 = ${number(size.x)}, d2 = 0, center = true);`];
  else if (shape.kind === 'sphere')
    body = [`sphere(d = ${number(size.x)});`];
  else if (shape.kind === 'cylinder')
    body = [`cylinder(h = ${number(size.z)}, d = ${number(size.x)}, center = true);`];
  else if (shape.kind === 'extrusion') {
    const profile = shape.profile!;
    body = nest(`linear_extrude(height = ${number(size.z)}, center = true)`, [
      profile.kind === 'rectangle'
        ? `square(${list([size.x, size.y])}, center = true);`
        : profile.kind === 'circle'
          ? `circle(d = ${number(size.x)});`
          : `polygon([${profile.points.map((point) => list([point.x, point.y])).join(', ')}]);`,
    ]);
  } else {
    const { operation, operands } = shape.boolean!;
    body = [
      `${operation}() {`,
      ...operands.flatMap((operand) =>
        indent(posed(operand.position, operand.rotation, solid(operand.shape, name))),
      ),
      '}',
    ];
  }
  return body;
}

/** Export accepted Model CAD solids as OpenSCAD text, without SCAD import or execution. */
export function exportModelCadScad(input: unknown): string {
  const model = validateModelCad(input);
  if (!model.objects.length) return fail('Create a CAD solid before exporting OpenSCAD.');
  const shapes = model.objects.map((object) => modelCadShape(object));
  const bodies = model.objects.flatMap((object, index) => {
    const color = [16, 8, 0].map((shift) =>
      Number((((modelCadColor(object) >> shift) & 0xff) / 255).toFixed(3)),
    );
    return [
      `// ${object.name}`,
      ...nest(
        `color(${list([...color, object.opacity])})`,
        posed(object.position, object.rotation, solid(shapes[index], object.name)),
      ),
      '',
    ];
  });
  return [
    '// OpenPE Model CAD exported for OpenSCAD.',
    '// OpenPE does not read this file; edit the model in OpenPE and export again.',
    '// Units: millimetres. Native PCB X/Y axes; Z = 0 is the PCB mid-plane.',
    '// OpenSCAD facets circular geometry with $fn.',
    '',
    '$fn = 96;',
    '',
    ...bodies,
  ].join('\n');
}
