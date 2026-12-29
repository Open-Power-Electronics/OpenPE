import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { homeExamples } from '../../lib/home-examples';
import { parseSExpr, children, child, num, type SExpr, val } from '../../lib/kicad/sexpr';
import { field, ref } from '../../scripts/examples/shared/kicad';
import { controllerPinout } from '../../scripts/examples/pfc-boost-stm32/controller';
import catalog from '../../resources/example-catalog/power-sourcing.json';
import { nativeDesignFiles } from '../fixtures/power-examples';

const text = (stem: string, file: string) => readFile(path.join('examples', stem, file), 'utf8');
const read = async (stem: string, file: string) => parseSExpr(await text(stem, file));
const props = (fp: SExpr, key: string) => val(field(fp, key), 2);

function inventory(source: string) {
  const records = source
    .trimEnd()
    .split('\n')
    .map((line) => {
      const matches = [...line.matchAll(/"((?:[^"]|"")*)"/g)];
      assert.equal(matches.map((m) => m[0]).join(','), line, 'Unquoted inventory data');
      return matches.map((m) => m[1].replaceAll('""', '"'));
    });
  const [headers, ...rows] = records;
  const items = rows.map((row) => {
    assert.equal(row.length, headers.length);
    return Object.fromEntries(headers.map((key, index) => [key, row[index]]));
  });
  const index = new Map(items.map((item) => [item.Reference, item]));
  assert.equal(index.size, rows.length);
  return index;
}

test('the offline catalog contains exactly the ordered identities, independent of price or stock', () => {
  assert.deepEqual(
    Object.keys(catalog.projects),
    homeExamples.map((e) => e.file),
  );
  const used = new Set(Object.values(catalog.projects).flatMap((rows) => Object.keys(rows)));
  assert.deepEqual(used, new Set(Object.keys(catalog.parts)));
  assert.equal(used.size, 292);
  assert.equal(
    Object.values(catalog.projects)
      .flatMap((rows) => Object.values(rows))
      .flat().length,
    796,
  );
  for (const code of used) assert.match(code, /^C[1-9]\d{0,11}$/);
});

test('the EMC model notice resolves to the pinned attribution, terms and hashes in the project', async () => {
  const stem = 'emc-flyback';
  const published = JSON.parse(await text(stem, 'docs/manifest.json'));
  const original = JSON.parse(
    await readFile('resources/example-catalog/footprints/emc-flyback/manifest.json', 'utf8'),
  );
  assert.deepEqual(published.mountingModel, original.mountingModel);
  assert.deepEqual(published.analyticalModels, original.analyticalModels);
  const model = 'emc-flyback-demo/WE-CMB_744822222.step';
  assert.deepEqual(published.models[model], {
    ...original.models[model],
    license: 'LICENSES/WURTH-KICAD-LICENSE.txt',
  });
  const { licenses } = published;
  assert.deepEqual(licenses.map(({ file }: { file: string }) => file).sort(), [
    'LICENSES/WURTH-KICAD-LICENSE.txt',
    'docs/README.md',
  ]);
  for (const { file, sha256 } of licenses) {
    const bytes = await readFile(path.join('examples', stem, file));
    assert.equal(createHash('sha256').update(bytes).digest('hex'), sha256);
  }
  assert.match(await text(stem, 'LICENSES/NOTICE.txt'), /WURTH-KICAD-LICENSE\.txt/);
});

for (const { file: stem, title } of homeExamples) {
  test(
    stem + ' native order codes match the checked inventory across all units and placed packages',
    async () => {
      const rows = inventory(await text(stem, 'docs/SOURCING.csv'));
      const placements = children(await read(stem, stem + '.kicad_pcb'), 'footprint').filter(
        (n) => !child(n, 'attr')?.includes('board_only'),
      );
      const installed = new Map(placements.map((fp) => [ref(fp), fp]));
      assert.equal(installed.size, placements.length);
      const codes = new Map<string, string>();
      for (const [code, list] of Object.entries(
        catalog.projects[stem as keyof typeof catalog.projects],
      )) {
        for (const name of list) {
          assert.ok(!codes.has(name));
          codes.set(name, code);
        }
      }
      const seen = new Set<string>();
      for (const file of nativeDesignFiles(stem).filter((f) => f.endsWith('.kicad_sch'))) {
        for (const symbol of children(await read(stem, file), 'symbol')) {
          const name = ref(symbol);
          if (name.startsWith('#')) continue;
          seen.add(name);
          const fp = installed.get(name),
            record = rows.get(name);
          assert.ok(record, name);
          assert.equal(!!fp, val(child(symbol, 'on_board')) === 'yes', name);
          assert.equal(record.Value, props(symbol, 'Value'), name);
          assert.equal(record['KiCad footprint'], fp ? val(fp) : '', name);
          const code = codes.get(name);
          if (code) {
            const part = catalog.parts[code as keyof typeof catalog.parts];
            const attributes = {
              'LCSC Part #': code,
              Manufacturer: part.manufacturer,
              'Manufacturer Part Number': part.mpn,
            };
            for (const [key, value] of Object.entries(attributes)) {
              assert.equal(record[key], value, name + ' ' + key);
              assert.equal(props(symbol, key), value, name + ' ' + key);
              if (fp) assert.equal(props(fp, key), value, name + ' ' + key);
            }
            assert.equal(record['Catalog package'], part.package);
            assert.equal(record['Checked (UTC)'], catalog.checked);
            assert.equal(record.Catalog, 'provider' in part ? part.provider : 'JLCPCB');
            assert.equal(record.Assembly === 'DNP', val(child(symbol, 'dnp')) === 'yes');
          } else {
            assert.equal(record['LCSC Part #'], '', name);
            assert.equal(props(symbol, 'LCSC Part #'), '', name);
            assert.notEqual(record.Assembly, 'Fitted');
            if (record.Assembly === 'Simulation only') {
              assert.equal(fp, undefined);
              assert.equal(val(child(symbol, 'in_bom')), 'no');
              assert.equal(val(child(symbol, 'exclude_from_sim')), 'no');
            } else if (record.Assembly === 'Mounting hole') assert.match(name, /^M?H[1-4]$/);
            else if (record.Assembly === 'Test pad') {
              assert.equal(stem, 'synchronous-sepic');
              assert.match(name, /^TP/);
              assert.equal(val(child(symbol, 'in_bom')), 'no');
            } else if (record.Assembly === 'Unspecified DNP') {
              assert.equal(stem, 'boost-pfc');
              assert.equal(val(child(symbol, 'dnp')), 'yes');
              assert.equal(record.Value, 'DNP');
            } else {
              if (
                ['synchronous-buck', 'active-clamp-forward', 'synchronous-sepic'].includes(stem)
              ) {
                assert.ok(fp, name);
                assert.equal(
                  record.Assembly,
                  stem === 'synchronous-buck' && name === 'C5'
                    ? 'OpenPE revision'
                    : val(child(symbol, 'dnp')) === 'yes'
                      ? 'Not populated'
                      : 'Upstream BOM',
                  name,
                );
                continue;
              }
              assert.equal(stem, 'llc-converter');
              if (record.Assembly === 'PCB copper') assert.match(name, /^(?:JP1|NT[12]|TP[1-6])$/);
              else assert.match(name, /^T1(?:\.[345])?$/);
            }
          }
        }
      }
      assert.deepEqual(seen, new Set(rows.keys()));
      for (const key of [...codes.keys(), ...installed.keys()]) assert.ok(seen.has(key), key);
      const guide = await text(stem, 'docs/README.md');
      assert.ok(guide.startsWith('# ' + title + '\n'));
      assert.ok(guide.includes(catalog.checked));
      for (const heading of [
        'Transient simulation',
        'Component selection',
        'Model sources',
        'Mounting hardware',
      ])
        assert.ok(guide.includes('\n## ' + heading + '\n'), stem + ' ' + heading);
      assert.equal(
        await text(stem, 'LICENSES/JLCEDA-NOTICE.txt'),
        await readFile('public/licenses/jlceda-attribution.txt', 'utf8'),
      );
      assert.equal(
        await text(stem, 'LICENSES/LICENSE-OpenPE.txt'),
        await readFile('LICENSE', 'utf8'),
      );
      assert.match(await text(stem, 'LICENSES/NOTICE.txt'), /docs\/README\.md/);
    },
  );
}

test('the external PFC module maps 40 inverted contacts to the two carrier sockets exactly once', async () => {
  const stem = 'boost-pfc';
  const sheet = await read(stem, stem + '.kicad_sch');
  const symbols = children(sheet, 'symbol');
  const controller = symbols.find((n) => ref(n) === 'A1')!;
  assert.equal(props(controller, 'LCSC Part #'), 'C22396880');
  assert.equal(val(child(controller, 'on_board')), 'no');
  assert.equal(val(child(controller, 'in_bom')), 'yes');
  assert.equal(val(child(controller, 'exclude_from_sim')), 'yes');
  assert.equal(
    props(
      symbols.find((n) => ref(n) === 'J5')!,
      'Sim.Name',
    ),
    'PE_PFC',
  );
  const pcb = await read(stem, stem + '.kicad_pcb');
  const regulator = symbols.find((n) => ref(n) === 'J7')!;
  assert.equal(props(regulator, 'Sim.Name'), 'PE_REG_3V3');
  assert.equal(props(regulator, 'Sim.Pins'), '18=1 20=2 19=3');
  const alternate = symbols.find((n) => ref(n) === 'U7')!;
  assert.equal(props(alternate, 'LCSC Part #'), 'C6186');
  assert.equal(val(child(alternate, 'dnp')), 'yes');
  assert.equal(val(child(alternate, 'exclude_from_sim')), 'yes');
  const table = await text(stem, 'docs/A1-PINOUT.csv');
  assert.equal(table, controllerPinout(pcb).toString());
  const contacts = table
    .trimEnd()
    .split('\n')
    .slice(1)
    .map((line) => line.split(','));
  assert.equal(contacts.length, 40);
  assert.deepEqual(
    new Set(contacts.map((row) => Number(row[2]))),
    new Set(Array.from({ length: 40 }, (_, i) => i + 1)),
  );
  assert.match(table, /,40,GND,J5,1,GND_311V\n/);
  assert.match(table, /,27,PA2,J5,14,PFC_PWM\n/);
  assert.match(table, /,1,PB12,J7,1,PB12\n/);
  assert.match(table, /,18,5V,J7,18,\+5V\n/);
});

test('LLC custom T1 records preserve the mixed core pair, winding leads and unmeasured checks', async () => {
  const stem = 'llc-converter';
  const parts = inventory(await text(stem, 'docs/SOURCING.csv'));
  const card = await text(stem, 'docs/T1-WINDING.md');
  const harness = children(await read(stem, 'sheets/harness.kicad_sch'), 'symbol');
  for (const [id, grade, code] of [
    ['T1.1', 'N97 · ungapped', 'C20788488'],
    ['T1.2', 'N27 · 1.00 mm gap', 'C22131783'],
  ]) {
    const half = harness.find((item) => ref(item) === id)!;
    for (const property of ['Value', 'Description', 'comment'])
      assert.ok(props(half, property).includes(grade));
    assert.equal(parts.get(id)!['LCSC Part #'], code);
    assert.ok(card.includes(code + ' · TDK ' + props(half, 'Manufacturer Part Number')));
  }
  for (const id of ['T1', 'T1.3', 'T1.4', 'T1.5']) {
    assert.equal(parts.get(id)!.Assembly, id === 'T1' ? 'Custom winding' : 'Winding material');
    assert.equal(parts.get(id)!['LCSC Part #'], '');
  }
  const pcb = await read(stem, stem + '.kicad_pcb');
  const transformer = children(pcb, 'footprint').find((item) => ref(item) === 'T1')!;
  assert.equal(props(transformer, 'Sim.Pins'), '1=1 2=2 3=3 4=4 5=5');
  const leads = [...card.matchAll(/^\| (\d) · (\w+) \| ([+−.\d]+) \| ([+−.\d]+) \|/gm)];
  assert.equal(leads.length, 5);
  for (const [, number, name, x, y] of leads) {
    const pad = children(transformer, 'pad').find((item) => val(item) === number)!;
    assert.equal(val(child(pad, 'pinfunction')), name);
    const at = child(pad, 'at')!;
    assert.deepEqual(
      [num(at), num(at, 2)],
      [x, y].map((n) => Number(n.replace('−', '-'))),
    );
  }
  const [header, ...checks] = (await text(stem, 'docs/T1-INSPECTION.csv')).trimEnd().split('\n');
  const columns = header.split(',');
  assert.ok(checks.some((row) => row.includes('Only W2 shorted')));
  assert.ok(checks.some((row) => row.includes('Only W3 shorted')));
  for (const check of checks) {
    const row = check.split(',');
    assert.equal(row.length, columns.length);
    assert.equal(row[columns.indexOf('Actual')], '');
  }
});

test('fitted PFC, balancer and LLC packages match the selected pitch, contact holes and terminal count', async () => {
  const board = async (stem: string) => {
    const source = await read(stem, stem + '.kicad_pcb');
    return (id: string) => children(source, 'footprint').find((fp) => ref(fp) === id)!;
  };
  const balancer = await board('battery-balancer'),
    pfc = await board('boost-pfc'),
    llc = await board('llc-converter');
  const pads = (fp: SExpr) => children(fp, 'pad').filter((p) => val(p));
  const pitch = (fp: SExpr) => {
    const [a, b] = pads(fp).map((p) => child(p, 'at')!);
    return Math.hypot(num(a) - num(b), num(a, 2) - num(b, 2));
  };
  for (const [fp, distance] of [
    [pfc('L1'), 28.7],
    [pfc('C11'), 22.5],
    [pfc('C12'), 22.5],
    [pfc('R1'), 25.4],
    [llc('C4'), 10],
    [llc('C_start1'), 3.5],
  ] as const)
    assert.ok(Math.abs(pitch(fp) - distance) < 1e-6, ref(fp));
  for (const [id, size] of Object.entries({ J201: 16, J401: 20, J501: 4, J502: 4 })) {
    const fp = balancer(id);
    const library = await read(
      'battery-balancer',
      'footprints/battery-balancer.pretty/' + val(fp).split(':')[1] + '.kicad_mod',
    );
    for (const item of [fp, library]) {
      assert.equal(pads(item).length, size);
      assert.ok(pads(item).every((p) => num(child(p, 'drill')) === 0.7));
      assert.match(val(child(item, 'descr')), /Contact holes 0\.70mm/);
    }
  }
  for (const name of ['K1', 'K2']) {
    const fp = pfc(name);
    assert.match(val(fp), /Songle/);
    assert.equal(pads(fp).length, 5);
    assert.ok(pads(fp).every((p) => num(child(p, 'drill')) === 1.3));
    assert.equal(props(fp, 'Sim.Pins'), '3=1 2=2 1=3 4=4 5=5');
  }
  assert.deepEqual(
    pads(llc('U11'))
      .map((p) => Number(val(p)))
      .sort((a, b) => a - b),
    Array.from({ length: 14 }, (_, n) => n + 1),
  );
  assert.equal(props(llc('C_start1'), 'Value'), '40F 3.8V');
  for (const id of ['D8', 'D15', 'D16'])
    assert.equal(props(llc(id), 'Sim.Name'), 'PE_CDSOD323_T15');
});
