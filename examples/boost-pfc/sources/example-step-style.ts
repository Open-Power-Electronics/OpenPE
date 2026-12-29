// SPDX-License-Identifier: CERN-OHL-S-2.0
import assert from 'node:assert/strict';

// AP214 appearance is separate from the OCC volumes. Fail closed if OCC changes
// the representation layout rather than assigning a material to the wrong part.
export function styleSolids(raw: Buffer, colors: string[], notice: string) {
  const source = raw
    .toString('ascii')
    .replaceAll('\r\n', '\n')
    .replace(/'\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d'/, "'2026-12-22T00:00:00'");
  const items = [
    ...source.matchAll(/ADVANCED_BREP_SHAPE_REPRESENTATION\('',\(#\d+,(#\d+)\),(#\d+)\);/g),
  ];
  assert.equal(items.length, colors.length);
  let next = Number([...source.matchAll(/^#(\d+) = /gm)].at(-1)![1]);
  const lines: string[] = [];
  const emit = (s: string) => {
    lines.push('#' + ++next + ' = ' + s + ';');
    return '#' + next;
  };
  const styles = new Map<string, string>();
  for (const [i, [, solid, context]] of items.entries()) {
    const hex = colors[i];
    if (!styles.has(hex)) {
      const rgb = hex.match(/../g)!.map((x) => (parseInt(x, 16) / 255).toFixed(6));
      const c = emit("COLOUR_RGB(''," + rgb.join(',') + ')');
      const fill = emit("FILL_AREA_STYLE_COLOUR(''," + c + ')');
      const area = emit("FILL_AREA_STYLE('',(" + fill + '))');
      const surface = emit('SURFACE_STYLE_FILL_AREA(' + area + ')');
      const side = emit("SURFACE_SIDE_STYLE('',(" + surface + '))');
      const usage = emit('SURFACE_STYLE_USAGE(.BOTH.,' + side + ')');
      styles.set(hex, emit('PRESENTATION_STYLE_ASSIGNMENT((' + usage + '))'));
    }
    const item = emit("STYLED_ITEM('',(" + styles.get(hex) + '),' + solid + ')');
    emit(
      "MECHANICAL_DESIGN_GEOMETRIC_PRESENTATION_REPRESENTATION('',(" + item + '),' + context + ')',
    );
  }
  return Buffer.from(
    source
      .replace('ISO-10303-21;', 'ISO-10303-21;\n/* ' + notice + ' */')
      .replace('ENDSEC;\nEND-ISO', lines.join('\n') + '\nENDSEC;\nEND-ISO'),
  );
}
