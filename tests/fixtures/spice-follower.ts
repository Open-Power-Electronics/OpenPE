import { emptyCircuit, libraries, uid } from '../../lib/circuit';
import { createLibraryPart } from '../../lib/library/catalog';
import { type SExpr } from '../../lib/kicad/sexpr';

export function followerFixture(amplifier: SExpr) {
  const d = emptyCircuit();
  d.title = 'MCP6001 unity-gain follower';
  const add = (l: SExpr, ref: string, x: number, y: number, value?: string) => {
    const part = createLibraryPart(d, l, x, y);
    part.ref = ref;
    if (value) part.value = value;
    d.libraries[part.libId] = l;
    d.parts.push(part);
    return part;
  };
  add(amplifier, 'U1', 101.6, 63.5);
  add(libraries['Simulation_SPICE:VDC'], 'V1', 50.8, 71.12, '5');
  const pulse = add(libraries['Simulation_SPICE:VPULSE'], 'V2', 76.2, 71.12);
  pulse.fields = {
    ...pulse.fields,
    'Sim.Params': 'y1=0.5 y2=2.5 td=10u tr=2u tf=2u tw=25u per=60u',
  };
  add(libraries['Device:R'], 'R1', 137.16, 71.12, '10k');
  const wire = (...points: number[][]) => {
    for (let i = 1; i < points.length; i++) {
      const [x, y] = points[i - 1];
      d.wires.push({ id: uid(), a: { x, y }, b: { x: points[i][0], y: points[i][1] } });
    }
  };
  wire([50.8, 66.04], [50.8, 45.72], [99.06, 45.72], [99.06, 55.88]);
  wire([76.2, 66.04], [76.2, 60.96], [93.98, 60.96]);
  wire([109.22, 63.5], [116.84, 63.5], [137.16, 63.5], [137.16, 67.31]);
  wire([93.98, 66.04], [87.63, 66.04], [87.63, 83.82], [116.84, 83.82], [116.84, 63.5]);
  d.junctions.push({ id: uid(), x: 116.84, y: 63.5 });
  for (const [i, [x, pin, y]] of [
    [50.8, 76.2, 86.36],
    [76.2, 76.2, 86.36],
    [99.06, 71.12, 76.2],
    [137.16, 74.93, 86.36],
  ].entries()) {
    add(libraries['power:GND'], '#PWR' + (i + 1), x, y);
    wire([x, pin], [x, y]);
  }
  d.labels = [
    { id: uid(), x: 137.16, y: 63.5, text: 'OUT' },
    { id: uid(), x: 76.2, y: 60.96, text: 'IN' },
    { id: uid(), x: 99.06, y: 45.72, text: 'VCC' },
  ];
  return d;
}
