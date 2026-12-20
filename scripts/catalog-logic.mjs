// Original, restricted nominal transfer models for fixed packages. The
// official tables supply the port functions, logic and static on-resistance.
// Finite output impedance, transition smoothing, off-state leakage and pole
// are shared approximations, not timing, power or protection specifications.
export function logicModels(write) {
  const ti = 'Texas Instruments (TI)';
  const url = (f) => 'https://www.ti.com/lit/ds/symlink/' + f.toLowerCase() + '.pdf';
  function record(
    family,
    tag,
    maker,
    source,
    mpns,
    pkg,
    labels,
    hi,
    lo,
    voltage,
    body,
    roles = {},
  ) {
    const id = 'catalog-' + family.toLowerCase() + tag;
    const subcircuit = 'OPE_NOM_' + family.toUpperCase();
    const pins = labels.map((_, i) => String(i + 1));
    const netlist = [
      '* OpenPE nominal signal model, ' + family,
      '.subckt ' + subcircuit + ' ' + pins.map((n) => 'p' + n).join(' '),
      'Ridle p' + hi + ' p' + lo + ' 10meg',
      ...body,
      '.ends ' + subcircuit,
      '',
    ].join('\n');
    write(
      {
        id,
        family,
        manufacturer: maker,
        mpns,
        packages: pkg,
        source,
        subcircuit,
        pins,
        pinNames: Object.fromEntries(labels.map((label, i) => [String(i + 1), label.split('|')])),
        roles: { inputSupply: String(hi), ground: String(lo), ...roles },
        voltage,
      },
      netlist,
    );
  }
  const bit = (n, hi, lo) =>
    '(0.5+0.5*tanh(20*(v(p' + n + ',p' + lo + ')-v(p' + hi + ',p' + lo + ')/2)))';
  const voltage = (hi, lo) => 'min(1,max(0,v(p' + hi + ',p' + lo + ')-0.5))';
  for (const code of ['97', '98', '99']) {
    const f = 'SN74LVC1G' + code,
      multi = code === '99';
    const labels = multi
      ? ['OE#|!OE|~{OE}|/OE|OE_N', 'A', 'B', 'GND', 'C', 'D', 'Y', 'VCC']
      : ['IN1|B', 'GND', 'IN0|A', 'Y|Y1', 'VCC', 'IN2|C'];
    const [hi, lo, o, ip] = multi ? [8, 4, 7, [2, 3, 5, 6]] : [5, 2, 4, [3, 1, 6]];
    const [a, b, c, d] = ip.map((n) => bit(n, hi, lo));
    const mux = multi
      ? '((' + b + '*' + c + ')+(' + a + '*(1-' + c + ')))'
      : '((' + a + '*' + c + ')+(' + b + '*(1-' + c + ')))';
    const fn = multi ? 'abs(' + mux + '-' + d + ')' : code === '98' ? '1-' + mux : mux;
    const en = voltage(hi, lo) + (multi ? '*(1-' + bit(1, hi, lo) + ')' : '');
    const body = [
      ...[...ip, ...(multi ? [1] : [])].map((n) => 'Ri' + n + ' p' + n + ' p' + lo + ' 1g'),
      'Btruth value p' + lo + ' V={' + fn + '}',
      'Rp value state 1k',
      'Cp state p' + lo + ' 3p',
      'Bup p' +
        hi +
        ' p' +
        o +
        ' I={v(p' +
        hi +
        ',p' +
        o +
        ')/25*' +
        en +
        '*min(1,max(0,v(state,p' +
        lo +
        ')))}',
      'Bdown p' +
        o +
        ' p' +
        lo +
        ' I={v(p' +
        o +
        ',p' +
        lo +
        ')/25*' +
        en +
        '*min(1,max(0,1-v(state,p' +
        lo +
        ')))}',
      'Cout p' + o + ' p' + lo + ' 3p',
    ];
    const packs = multi
      ? [
          ['DCU', 'VSSOP-8'],
          ['DCT', 'SSOP-8'],
        ]
      : [
          ['DBV', 'SOT-23-6'],
          ['DCK', 'SC-70-6'],
        ];
    for (const [suffix, pkg] of packs)
      record(
        f,
        '-' + suffix.toLowerCase(),
        ti,
        url(f),
        [f + suffix + 'R', f + suffix + 'T'],
        [pkg],
        labels,
        hi,
        lo,
        5.5,
        body,
        { inputs: [...ip, ...(multi ? [1] : [])].map(String), output: String(o) },
      );
  }
  // The two directions of each channel share one finite-resistance switch.
  const paths = (hi, lo, ron, connections, minimum) => {
    const lines = ['.model swpath sw(ron=' + ron + ' roff=1e10 vt=0.5 vh=0.02)'];
    const pins = new Set(),
      ctl = new Set();
    for (const [index, [x, y, select]] of connections.entries()) {
      const enable = select
        .map((n) => (n > 0 ? bit(n, hi, lo) : '(1-' + bit(-n, hi, lo) + ')'))
        .join('*');
      lines.push(
        'Bsel' +
          index +
          ' b' +
          index +
          ' p' +
          lo +
          ' V={min(1,max(0,v(p' +
          hi +
          ',p' +
          lo +
          ')-' +
          (minimum - 1) +
          '))*' +
          enable +
          '}',
        'Rsel' + index + ' b' + index + ' a' + index + ' 1k',
        'Csel' + index + ' a' + index + ' p' + lo + ' 5p',
        'S' + index + ' p' + x + ' p' + y + ' a' + index + ' p' + lo + ' swpath',
      );
      pins.add(x);
      pins.add(y);
      for (const n of select) ctl.add(Math.abs(n));
    }
    for (const n of pins) lines.push('Cp' + n + ' p' + n + ' p' + lo + ' 5p');
    for (const n of ctl) lines.push('Rg' + n + ' p' + n + ' p' + lo + ' 1g');
    return lines;
  };
  for (const single of [false, true]) {
    const f = 'SN74LVC1G' + (single ? '66' : '3157'),
      lo = single ? 3 : 2;
    const labels = single ? ['A', 'B', 'GND', 'C', 'VCC'] : ['B2', 'GND', 'B1', 'A', 'VCC', 'S'];
    for (const [suffix, pkg] of [
      ['DBV', 'SOT-23-'],
      ['DCK', 'SC-70-'],
    ])
      record(
        f,
        '-' + suffix.toLowerCase(),
        ti,
        url(f),
        [f + suffix + 'R', f + suffix + 'T'],
        [pkg + labels.length],
        labels,
        5,
        lo,
        5.5,
        paths(
          5,
          lo,
          single ? 5.5 : 7,
          single
            ? [[1, 2, [4]]]
            : [
                [1, 4, [6]],
                [3, 4, [-6]],
              ],
          1.65,
        ),
      );
  }
  const dec = (data, z, selection) =>
    data.map((n, i) => [n, z, [-6, ...selection.map((a, k) => (i & (1 << k) ? a : -a))]]);
  const routes = {
    4051: dec([13, 14, 15, 12, 1, 5, 2, 4], 3, [11, 10, 9]),
    4052: [...dec([12, 14, 15, 11], 13, [10, 9]), ...dec([1, 5, 2, 4], 3, [10, 9])],
    4053: [...dec([12, 13], 14, [11]), ...dec([2, 1], 15, [10]), ...dec([5, 3], 4, [9])],
    4066: [
      [1, 2, [13]],
      [4, 3, [5]],
      [8, 9, [6]],
      [11, 10, [12]],
    ],
  };
  const names = {
    4051: [
      'X4|IO4',
      'X6|IO6',
      'X|COM|COMMON|IO',
      'X7|IO7',
      'X5|IO5',
      'INH|INHIBIT',
      'VEE',
      'VSS',
      'C',
      'B',
      'A',
      'X3|IO3',
      'X0|IO0',
      'X1|IO1',
      'X2|IO2',
      'VDD',
    ],
    4052: [
      'Y0',
      'Y2',
      'Y',
      'Y3',
      'Y1',
      'INH|INHIBIT',
      'VEE',
      'VSS',
      'B',
      'A',
      'X3',
      'X0',
      'X',
      'X1',
      'X2',
      'VDD',
    ],
    4053: [
      'Y1|BY|INOUT/BY',
      'Y0|BX|INOUT/BX',
      'Z1|CY|INOUT/CY',
      'Z|C|OUTIN/CX/OR/CY',
      'Z0|CX|INOUT/CX',
      'INH|INHIBIT',
      'VEE',
      'VSS',
      'C',
      'B',
      'A',
      'X0|AX|AX/INOUT',
      'X1|AY|AY/INOUT',
      'X|A|OUTIN/AX/OR/AY',
      'Y|B|OUTIN/BX/OR/BY',
      'VDD',
    ],
    4066: [
      '1A|A|SIG_A_IN/OUT',
      '1B|B|SIG_A_OUT/IN',
      '2B|D|SIG_B_OUT/IN',
      '2A|C|SIG_B_IN/OUT',
      '2C|CONTROL B|CONTROL_B',
      '3C|CONTROL C|CONTROL_C',
      'VSS',
      '3A|E|SIG_C_IN/OUT',
      '3B|F|SIG_C_OUT/IN',
      '4B|H|SIG_D_OUT/IN',
      '4A|G|SIG_D_IN/OUT',
      '4C|CONTROL D|CONTROL_D',
      '1C|CONTROL A|CONTROL_A',
      'VDD',
    ],
  };
  const hc = {
    4051: 'Y4 Y6 Z Y7 Y5 E VEE GND S2 S1 S0 Y3 Y0 Y1 Y2 VCC',
    4052: '2Y0 2Y2 2Z 2Y3 2Y1 E VEE GND S1 S0 1Y3 1Y0 1Z 1Y1 1Y2 VCC',
    4053: '2Y1 2Y0 3Y1 3Z 3Y0 E VEE GND S3 S2 S1 1Y0 1Y1 1Z 2Z VCC',
    4066: '1Y 1Z 2Z 2Y 2E 3E GND 3Y 3Z 4Z 4Y 4E 1E VCC',
  };
  for (const [typ, list] of Object.entries(routes)) {
    const sw = typ === '4066',
      hi = sw ? 14 : 16,
      lo = hi / 2;
    const body = (ron, uv) => [...paths(hi, lo, ron, list, uv), ...(sw ? [] : ['Rvee p7 p8 1g'])];
    const cd = 'CD' + typ + 'B',
      nf = '74HC' + typ;
    for (const [suffix, pkg] of [
      ['E', 'PDIP-'],
      ['M', 'SOIC-'],
    ]) {
      record(
        cd,
        '-' + suffix.toLowerCase(),
        ti,
        url(cd),
        suffix === 'E' ? [cd + 'E'] : [cd + 'M', cd + 'M96'],
        [pkg + hi, ...(suffix === 'E' ? ['DIP-' + hi] : [])],
        names[typ],
        hi,
        lo,
        18,
        body(470, 3),
      );
    }
    for (const [suffix, pkg] of [
      ['D', 'SOIC-'],
      ['PW', 'TSSOP-'],
    ]) {
      record(
        nf,
        '-' + suffix.toLowerCase(),
        'Nexperia',
        'https://assets.nexperia.com/documents/data-sheet/74HC_HCT' + typ + '.pdf',
        [nf + suffix + ',118', nf + suffix + ',653'],
        [pkg + hi],
        hc[typ].split(' ').map((s) => (s === 'E' ? 'E|E#|!E|~{E}|/E' : s)),
        hi,
        lo,
        6,
        body(sw ? 54 : 90, 2),
      );
    }
  }
}
