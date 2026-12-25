/** Show a stored number the way a spreadsheet does, for the format codes found in
 * ordinary workbooks. A code outside that subset shows the plain value. A date
 * never falls back to its serial number. */
const isoDate = 'yyyy-mm-dd';
const money = '#,##0;(#,##0)';
const cents = '#,##0.00;(#,##0.00)';
// A file leaves these codes out. Where they follow the reader's region, dates
// use the ISO order and amounts have no currency sign.
export const builtInFormats = new Map([
  [1, '0'],
  [2, '0.00'],
  [3, '#,##0'],
  [4, '#,##0.00'],
  ...[5, 6, 37, 38, 41, 42].map((id) => [id, money]),
  ...[7, 8, 39, 40, 43, 44].map((id) => [id, cents]),
  [9, '0%'],
  [10, '0.00%'],
  [11, '0.00E+00'],
  [14, isoDate],
  [15, 'd-mmm-yy'],
  [16, 'd-mmm'],
  [17, 'mmm-yy'],
  [18, 'h:mm AM/PM'],
  [19, 'h:mm:ss AM/PM'],
  [20, 'h:mm'],
  [21, 'h:mm:ss'],
  [22, `${isoDate} h:mm`],
  ...[27, 28, 29, 30, 31, 32, 33, 34, 35, 36].map((id) => [id, 'e']),
  [45, 'mm:ss'],
  [46, '[h]:mm:ss'],
  [47, 'mm:ss.0'],
  [48, '##0.0E+0'],
  ...[50, 51, 52, 53, 54, 55, 56, 57, 58].map((id) => [id, 'e']),
]);

const months =
  'January February March April May June July August September October November December'.split(
    ' ',
  );
const weekdays = 'Sunday Monday Tuesday Wednesday Thursday Friday Saturday'.split(' ');
const pad = (value, size) => String(value).padStart(size, '0');
// Fifteen digits are all a spreadsheet keeps. More would show binary noise.
const general = (value) => String(Number(value.toPrecision(15)));

const pattern = new RegExp(
  [
    '"(?<quoted>[^"]*)"',
    '\\\\(?<escaped>.)',
    '(?<space>_.)',
    '\\*.',
    '\\[(?<elapsed>h+|m+|s+)\\]',
    '\\[\\$(?<currency>[^\\]-]*)[^\\]]*\\]',
    '\\[(?:black|blue|cyan|green|magenta|red|white|yellow|color ?\\d+)\\]',
    '(?<half>AM/PM|A/P)',
    '(?<date>y+|m+|d+|h+|s+)',
    '(?<=s\\]?)\\.(?<fraction>0+)',
    '(?<whole>[0#?](?:[0#?,]*[0#?])?)(?<scale>,*)(?:\\.(?<decimals>[0#?]*)(?<scale2>,*))?(?:(?<exponent>E[+-])(?<power>0+))?',
    '(?<percent>%)',
    "(?<literal>[ $€£¥+\\-/():!^&'~{}<>=,.])",
  ].join('|'),
  'iuy',
);

function parseSection(section) {
  const tokens = [];
  pattern.lastIndex = 0;
  while (pattern.lastIndex < section.length) {
    const groups = pattern.exec(section)?.groups;
    if (!groups) return null;
    const literal = groups.quoted ?? groups.escaped ?? groups.currency ?? groups.literal;
    if (literal !== undefined) tokens.push({ kind: 'literal', text: literal });
    else if (groups.space) tokens.push({ kind: 'literal', text: ' ' });
    else if (groups.elapsed)
      tokens.push({ kind: `[${groups.elapsed[0].toLowerCase()}]`, size: groups.elapsed.length });
    else if (groups.half) tokens.push({ kind: 'half', size: groups.half.length });
    else if (groups.date)
      tokens.push({ kind: groups.date[0].toLowerCase(), size: groups.date.length });
    else if (groups.fraction) tokens.push({ kind: 'fraction', size: groups.fraction.length });
    else if (groups.percent) tokens.push({ kind: 'percent', text: '%' });
    else if (groups.whole) tokens.push({ kind: 'number', ...groups });
  }
  // m counts minutes beside hours or seconds, and months anywhere else.
  const parts = tokens.filter(({ kind }) => kind !== 'literal');
  for (const [index, token] of parts.entries())
    if (token.kind === 'm')
      token.kind =
        /h/.test(parts[index - 1]?.kind) || /s/.test(parts[index + 1]?.kind) ? 'minute' : 'month';
  return tokens;
}

function sectionsOf(code) {
  const sections = [''];
  for (const [part] of code.matchAll(/"[^"]*"|\\.|\[[^\]]*\]|[^]/gu)) {
    if (part === ';') sections.push('');
    else sections[sections.length - 1] += part;
  }
  return sections;
}

function dateOf(value, date1904, unit) {
  const serial = value + (date1904 ? 1462 : 0);
  if (!(serial >= 0 && serial < 2_958_466)) return null;
  // The 1900 calendar counts a 29 February that never happened.
  const days = serial < 60 ? serial + 1 : serial;
  return new Date(
    Date.UTC(1899, 11, 30) + Math.round((Math.round(days * 86400 * unit) / unit) * 1000),
  );
}

function formatDate(value, tokens, date1904) {
  const unit = 10 ** (tokens.find(({ kind }) => kind === 'fraction')?.size ?? 0);
  const date = dateOf(value, date1904, unit);
  if (!date) return null;
  const twelve = tokens.some(({ kind }) => kind === 'half');
  const hours = date.getUTCHours();
  const month = date.getUTCMonth();
  const elapsed = Math.floor(value * 86400 + 1e-6);
  const show = {
    literal: ({ text }) => text,
    y: ({ size }) => (size > 2 ? date.getUTCFullYear() : pad(date.getUTCFullYear() % 100, 2)),
    month: ({ size }) =>
      size > 4
        ? months[month][0]
        : size === 4
          ? months[month]
          : size === 3
            ? months[month].slice(0, 3)
            : pad(month + 1, size),
    d: ({ size }) =>
      size > 3
        ? weekdays[date.getUTCDay()]
        : size === 3
          ? weekdays[date.getUTCDay()].slice(0, 3)
          : pad(date.getUTCDate(), size),
    h: ({ size }) => pad(twelve ? hours % 12 || 12 : hours, size),
    minute: ({ size }) => pad(date.getUTCMinutes(), size),
    s: ({ size }) => pad(date.getUTCSeconds(), size),
    fraction: ({ size }) => `.${pad(Math.round((date.getUTCMilliseconds() / 1000) * unit), size)}`,
    half: ({ size }) => (hours < 12 ? 'AM' : 'PM').slice(0, size > 3 ? 2 : 1),
    '[h]': ({ size }) => pad(Math.floor(elapsed / 3600), size),
    '[m]': ({ size }) => pad(Math.floor(elapsed / 60), size),
    '[s]': ({ size }) => pad(elapsed, size),
  };
  return tokens.map((token) => show[token.kind]?.(token) ?? '').join('');
}

function round(value, decimals) {
  const text = general(value);
  if (text.includes('e')) return value.toFixed(decimals);
  // Shift the decimal text. Binary halves would round 1.005 down.
  return Number(`${Math.round(Number(`${text}e${decimals}`))}e-${decimals}`).toFixed(decimals);
}

function formatAmount(value, { whole, scale, scale2 = '', decimals = '', exponent, power }) {
  const least = decimals.replace(/[#?]+$/, '').length;
  let number = value / 1000 ** (scale.length + scale2.length);
  let suffix = '';
  if (exponent) {
    const [mantissa, digits] = number.toExponential(decimals.length).split('e');
    number = Number(mantissa);
    const sign = digits[0] === '-' ? '-' : exponent[1] === '+' ? '+' : '';
    suffix = `E${sign}${pad(digits.slice(1), power.length)}`;
  }
  let [front, back = ''] = round(number, decimals.length).split('.');
  while (back.length > least && back.endsWith('0')) back = back.slice(0, -1);
  const width = whole.replace(/[^0]/g, '').length;
  front = front === '0' && !width ? '' : pad(front, width);
  if (whole.includes(',')) front = front.replace(/\B(?=(?:\d{3})+$)/g, ',');
  return `${front}${back && `.${back}`}${suffix}`;
}

export function displayedNumber(value, code = 'General', date1904 = false) {
  const sections = sectionsOf(code);
  // Conditions such as [>=1000] choose a section by themselves.
  if (sections.some((section) => /^\s*(?:\[[^\]]*\])*\[[<>=]/.test(section))) return general(value);
  const index = value < 0 && sections.length > 1 ? 1 : value === 0 && sections.length > 2 ? 2 : 0;
  const section = sections[index];
  const bare = section.replace(/"[^"]*"|\\.|\[\$[^\]]*\]|_.|\*./gu, '');
  if (/general|@/i.test(bare)) return general(value);
  const tokens = parseSection(section);
  if (/[ymdhsge]/i.test(bare.replace(/\[(?!h|m|s)[^\]]*\]|E[+-]/gi, ''))) {
    const shown = tokens && !tokens.some(({ kind }) => kind === 'number' || kind === 'percent');
    const text = shown ? formatDate(value, tokens, date1904) : null;
    if (text !== null) return text.trim();
    const date = dateOf(value, date1904, 1)?.toISOString();
    if (!date) return general(value);
    const time = value % 1 ? date.slice(11, 19) : '';
    return value < 1 && time ? time : `${date.slice(0, 10)} ${time}`.trim();
  }
  if (!tokens || tokens.filter(({ kind }) => kind === 'number').length > 1) return general(value);
  const percent = tokens.filter(({ kind }) => kind === 'percent').length;
  const size = Math.abs(value) * 100 ** percent;
  const shown = tokens
    .map((token) => (token.kind === 'number' ? formatAmount(size, token) : token.text))
    .join('')
    .trim();
  return value < 0 && index === 0 && /[1-9]/.test(shown) ? `-${shown}` : shown;
}
