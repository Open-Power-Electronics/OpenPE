// Select a frozen rule only from the typed attributes of a single controlled
// catalog row. Descriptions, part names, search text and agent hints play no role.
const scale = { '': 1, p: 1e-12, n: 1e-9, u: 1e-6, m: 1e-3, k: 1e3, M: 1e6, G: 1e9 };
function scalar(text, unit, signed = false) {
  const m = /^(-?)([0-9]+(?:\.[0-9]+)?)([pnumkMG]?)([^0-9]*)$/.exec(text ?? '');
  if (!m || m[4] !== unit || (m[1] && !signed)) return NaN;
  return Number(m[2]) * scale[m[3]];
}
function span(text) {
  const pair = text?.split('~') ?? [];
  if (pair.length !== 2) return {};
  const uvmin = scalar(pair[0], 'V'),
    ulimit = scalar(pair[1], 'V');
  return uvmin < ulimit ? { uvmin, ulimit } : {};
}
function anchored(text, unit) {
  const pair = text?.split('@') ?? [];
  if (pair.length === 1) return scalar(pair[0], unit);
  if (pair.length !== 2) return NaN;
  const at = pair[1].replace(/^\((.*)\)$/, '$1');
  if (!/^[0-9]+(?:\.[0-9]+)?[pnum]?[AV](?:,[0-9]+(?:\.[0-9]+)?pF)?$/.test(at)) return NaN;
  return scalar(pair[0], unit);
}
function slew(text) {
  const m = /^([0-9.]+)V\/(m|u|n)?s$/.exec(text ?? '');
  return m ? Number(m[1]) / scale[m[2] ?? ''] : NaN;
}

export function catalogParameters(category, attributes) {
  if (!Array.isArray(attributes) || attributes.length > 100) return;
  const a = new Map();
  for (const row of attributes) {
    const key = row?.attribute_name_en,
      value = row?.attribute_value_name;
    if (
      typeof key !== 'string' ||
      !key ||
      key !== key.trim() ||
      typeof value !== 'string' ||
      value.length > 256 ||
      a.has(key)
    )
      return;
    a.set(key, value.trim().replace(/[μµ]/g, 'u').replace(/−/g, '-'));
  }
  const read = (name, unit, signed) => scalar(a.get(name), unit, signed);
  const make = (names, params) => {
    if (!Object.values(params).every(Number.isFinite)) return;
    return {
      rules: names.split(' '),
      values: Object.fromEntries(
        Object.entries(params).map(([k, v]) => [k, Number(v.toPrecision(9))]),
      ),
    };
  };
  if (category === 'MOSFETs') {
    const kind = /^([NP])-CHANNEL$/.exec(a.get('Type')?.toUpperCase() ?? '')?.[1];
    if (
      !kind ||
      a.get('Number')?.toUpperCase() !== '1 ' + kind + '-CHANNEL' ||
      !['-', 'Standalone'].includes(a.get('Configuration'))
    )
      return;
    const signed = kind === 'P',
      r = a.get('RDS(on)')?.split('@');
    if (r?.length !== 2) return;
    const vgate = scalar(r[1], 'V', signed),
      vtval = read('Gate Threshold Voltage (Vgs(th))', 'V', signed);
    if (!(vgate > vtval)) return;
    return make(kind === 'N' ? 'nmos' : 'pmos', {
      ronval: scalar(r[0], 'Ω'),
      vgate,
      vtval,
      cinput: read('Input Capacitance(Ciss)', 'F'),
      coutp: read('Output Capacitance(Coss)', 'F'),
      ulimit: read('Drain to Source Voltage', 'V', signed),
    });
  }
  if (category === 'Bipolar (BJT)') {
    const type = a.get('type');
    if (
      !['NPN', 'PNP'].includes(type) ||
      a.get('Number') !== '1 ' + type ||
      !['-', 'Standalone'].includes(a.get('Configuration'))
    )
      return;
    return make(type.toLowerCase(), {
      hfe: read('DC Current Gain', ''),
      ftval: read('Transition frequency(fT)', 'Hz'),
      ulimit: read('Collector - Emitter Voltage VCEO', 'V', type === 'PNP'),
    });
  }
  const supply = a.get('Voltage - Supply'),
    iqnom = read('Quiescent Current', 'A'),
    imax = read('Output Current', 'A');
  const vnom = read('Output Voltage', 'V'),
    verror = read('Vos - Input Offset Voltage', 'V');
  if (category === 'Voltage Regulators - Linear, Low Drop Out (LDO) Regulators') {
    if (
      a.get('Output Type') !== 'Fixed' ||
      a.get('Output Configuration') !== 'Positive' ||
      a.get('Number of Outputs') !== '1'
    )
      return;
    const ulimit = span(supply).ulimit ?? scalar(supply, 'V'),
      dropv = anchored(a.get('Voltage Dropout'), 'V');
    if (!(vnom + dropv <= ulimit)) return;
    return make('reg reg-en', { vnom, dropv, imax, iqnom: read('standby current', 'A'), ulimit });
  }
  if (category === 'Voltage Reference') {
    const mode = a.get('Output Type');
    if (a.get('Reference Type') === 'Series' && mode === 'Fixed') {
      const { uvmin, ulimit } = span(supply);
      if (uvmin > vnom) return make('ref-series', { vnom, uvmin, ulimit, iqnom, imax });
    }
    if (a.get('Reference Type') !== 'Parallel') return;
    const iknee = read('Minimum Cathode Current for Regulation', 'A');
    if (!(imax > iknee)) return;
    if (mode === 'Fixed') return make('ref-shunt', { vnom, imax, iknee, ulimit: vnom });
    const range = span(a.get('Output Voltage'));
    if (mode === 'Adjustable')
      return make('ref-adj', { vnom: range.uvmin, ulimit: range.ulimit, imax, iknee });
  }
  if (category === 'Analog Switches, Multiplexers') {
    // A positive single supply, one SPDT path pair and explicit normally
    // closed/open contacts are required. No channel polarity is inferred.
    if (
      a.get('Switch Circuit') !== '2:1' ||
      a.get('Number of Channels') !== '1' ||
      !a.get('Features')?.includes('Bidirectional analog channel') ||
      /fault|level shift|isolat|fail.safe|latched/i.test(a.get('Features'))
    )
      return;
    const { uvmin, ulimit } = span(supply);
    if (!(uvmin > 0 && ulimit <= 24)) return;
    return make('spdt', {
      uvmin,
      ulimit,
      ronval: read('Ron', 'Ω'),
      conval: read('Con', 'F'),
      tonval: read('Turn-on time', 's'),
      toffval: read('Turn-off time', 's'),
    });
  }
  if (category === 'Logic Gates') {
    const gate = /^(AND|NAND|OR|NOR|XOR) Gate$/.exec(a.get('Logic Type') ?? '')?.[1]?.toLowerCase();
    const count = a.get('Number of Gates');
    if (
      !gate ||
      !['1', '2', '4'].includes(count) ||
      a.get('Inputs per Gates') !== '2' ||
      /open[- ]?(?:drain|collector)|configurable|3-state|tri-state/i.test(a.get('Features'))
    )
      return;
    const { uvmin, ulimit } = span(supply);
    // The symmetric output template is only qualified for actively driven
    // levels. Leakage specified in place of source drive is not a high state.
    const sink = read('Current - Output Low(IOL)', 'A'),
      source = read('Current - Output High(IOH)', 'A', true);
    const iol = Math.min(sink, source);
    if (iol < 0.0001 || Math.max(sink, source) > 10 * iol) return;
    return make(gate + (count === '1' ? '' : '-x' + count), {
      uvmin,
      ulimit,
      iqnom,
      iol,
      tpd: anchored(a.get('Propagation Delay'), 's'),
    });
  }
  const count =
    { 'Single-channel': '1', 'Two channels': '2', 'Dual-channel': '2', 'Four channels': '4' }[
      a.get('Number of Channels')
    ] ?? a.get('Number of Channels');
  if (!['1', '2', '4'].includes(count)) return;
  const suffix = count === '1' ? '' : '-x' + count;
  const { uvmin, ulimit } = span(
    a.get(category === 'Operational Amplifier' ? 'Single supply' : 'Single Supply'),
  );
  if (
    !uvmin ||
    !ulimit ||
    /latch|built-in reference|enable|shutdown|differential output|digital output/i.test(
      a.get('Features'),
    )
  )
    return;
  if (category === 'Comparators') {
    const push = a.get('Output Type') === 'Push-pull';
    if (!push && !/^Open[ -](?:Collector|Drain)$/i.test(a.get('Output Type'))) return;
    // Family-limited output stage, no individual component drive-current claim.
    return make((push ? 'cmp-push' : 'cmp-open') + suffix, {
      uvmin,
      ulimit,
      iqnom,
      verror,
      tpd: read('Propagation Delay Time', 's'),
      iol: 0.005,
    });
  }
  const srval = slew(a.get('Slew Rate'));
  if (category === 'Operational Amplifier') {
    const head = /rail-to-rail (?:input and )?output/i.test(a.get('Rail to Rail')) ? 0.05 : 0.75;
    if (head * 2 >= uvmin) return;
    return make('opamp' + suffix, {
      uvmin,
      ulimit,
      iqnom,
      imax,
      verror,
      srval,
      gbval: read('Gain Bandwidth Product', 'Hz'),
      head,
    });
  }
  if (category === 'Current Sense Amplifiers' && count === '1') {
    return make('sense sense-ref', {
      uvmin,
      ulimit,
      iqnom,
      imax,
      verror,
      srval,
      gbval: read('Bandwidth', 'Hz'),
      head: 0.05,
      gainv: read('Gain', 'V/V'),
    });
  }
}
