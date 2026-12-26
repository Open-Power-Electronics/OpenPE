import sax from 'sax';
import yauzl from 'yauzl';
import { builtInFormats, displayedNumber } from './spreadsheet-number.mjs';

export const officeLimits = Object.freeze({
  fileBytes: 32 * 1024 * 1024,
  // Counted while inflating, so a small archive cannot fill the memory.
  expandedBytes: 128 * 1024 * 1024,
  parts: 10_000,
  textBytes: 8 * 1024 * 1024,
});

/** The message completes a sentence that starts with the file name. */
export class UnreadableDocument extends Error {}
const damaged = 'is damaged, password protected or not a real Office file';

const local = (name) => name.slice(name.indexOf(':') + 1);
const attribute = (attributes, name) => {
  const key = Object.keys(attributes).find((item) => local(item) === name);
  return key === undefined ? undefined : attributes[key];
};
const relationship = (attributes, name) => {
  const key = Object.keys(attributes).find((item) => item.endsWith(`:${name}`));
  return key === undefined ? undefined : attributes[key];
};
const oneLine = (text) => text.replace(/\s+/g, ' ').trim();

/** An Office file is a ZIP archive of XML parts. Nothing in it becomes a disk path. */
async function openParts(bytes, limits) {
  const zip = await yauzl.fromBufferPromise(bytes);
  const entries = new Map();
  let expanded = 0;
  for await (const entry of zip.eachEntry()) {
    if (entries.size >= limits.parts) throw new UnreadableDocument('holds too many parts');
    entries.set(entry.fileName.toLowerCase(), entry);
  }
  const find = (name) => entries.get(name.replace(/^\//, '').toLowerCase());

  /** Stream one part through the parser. A handler returns false to stop early. */
  async function parse(name, { open = () => {}, text = () => {}, close = () => {} }) {
    const entry = find(name);
    if (!entry) return false;
    const tooLarge = () => new UnreadableDocument('expands to more than 128 MiB');
    if (expanded + entry.uncompressedSize > limits.expandedBytes) throw tooLarge();
    const parser = sax.parser(true);
    let stopped = false;
    parser.onerror = (error) => {
      throw error;
    };
    // Office never writes one. Entity definitions belong to attacks.
    parser.ondoctype = () => {
      throw new UnreadableDocument(damaged);
    };
    parser.onopentag = (node) => {
      if (!stopped) stopped = open(local(node.name), node.attributes) === false;
    };
    parser.onclosetag = (tag) => {
      if (!stopped) stopped = close(local(tag)) === false;
    };
    parser.ontext = parser.oncdata = (value) => {
      if (!stopped) text(value);
    };
    let decoder;
    for await (const chunk of await zip.openReadStreamPromise(entry)) {
      expanded += chunk.length;
      if (expanded > limits.expandedBytes) throw tooLarge();
      decoder ??= new TextDecoder(
        chunk[0] === 0xff && chunk[1] === 0xfe
          ? 'utf-16le'
          : chunk[0] === 0xfe && chunk[1] === 0xff
            ? 'utf-16be'
            : 'utf-8',
      );
      parser.write(decoder.decode(chunk, { stream: true }));
      if (stopped) return true;
    }
    parser.write(decoder?.decode() ?? '').close();
    return true;
  }

  /** Links from one part to others, by type. Targets are relative to that part. */
  async function links(name) {
    const slash = name.lastIndexOf('/') + 1;
    const result = [];
    await parse(`${name.slice(0, slash)}_rels/${name.slice(slash)}.rels`, {
      open(tag, attributes) {
        const { Id: id, Type: type, Target: target, TargetMode: mode } = attributes;
        if (tag !== 'Relationship' || !type || !target || mode === 'External') return;
        const from = target.startsWith('/') ? '/' : `/${name.slice(0, slash)}`;
        const { pathname } = new URL(from + target.replace(/^\//, ''), 'part://office');
        result.push({
          id,
          type: type.slice(type.lastIndexOf('/') + 1),
          part: decodeURIComponent(pathname.slice(1)),
        });
      },
    });
    return result;
  }
  async function main() {
    const part = (await links('')).find(({ type }) => type === 'officeDocument')?.part;
    if (!part || !find(part)) throw new UnreadableDocument(damaged);
    return part;
  }
  return { parse, links, main };
}

/** Collect text up to a limit. The start of a very long document is still worth reading. */
function textBudget(limits) {
  let bytes = 0;
  return {
    cut: false,
    add(text) {
      bytes += Buffer.byteLength(text) + 8;
      if (bytes > limits.textBytes) this.cut = true;
      return !this.cut;
    },
  };
}

// The Symbol font keeps Ω, ± and ≤ under private codes. Losing one changes a limit.
const symbolFont = new Map(
  Object.entries({
    0x41: 'ΑΒΧΔΕΦΓΗΙϑΚΛΜΝΟΠΘΡΣΤΥςΩΞΨΖ',
    0x61: 'αβχδεφγηιϕκλμνοπθρστυϖωξψζ',
    0xa2: '′≤⁄∞ƒ♣♦♥♠↔←↑→↓°±″≥×∝∂•÷≠≡≈…',
    0xd5: '∏√⋅¬∧∨⇔⇐⇑⇒⇓',
  }).flatMap(([start, text]) => [...text].map((char, index) => [Number(start) + index, char])),
);

function symbol(font, char) {
  const code = Number.parseInt(char, 16);
  if (!(code > 0 && code <= 0xffff)) return '';
  if (code < 0xf000 || code > 0xf0ff) return String.fromCharCode(code);
  return (font === 'Symbol' && symbolFont.get(code & 0xff)) || '\ufffd';
}

/** Paragraphs in reading order. A table row becomes one line. */
export async function wordText(bytes, limits = officeLimits) {
  const parts = await openParts(bytes, limits);
  const budget = textBudget(limits);
  const body = [];
  // A table cell collects its own lines, and a text box sits inside a paragraph.
  const blocks = [body];
  const paragraphs = [];
  const rows = [];
  let skipped = 0;
  let settings = 0;
  let run = 0;
  let hidden = false;
  let writing = false;
  const append = (text) => {
    if (!skipped && !hidden && paragraphs.length) paragraphs[paragraphs.length - 1] += text;
  };
  const emit = (line) => {
    const block = blocks.at(-1);
    block.push(line);
    return block !== body || budget.add(line);
  };
  await parts.parse(await parts.main(), {
    open(tag, attributes) {
      if (tag === 'Fallback' || tag === 'moveFrom') skipped++;
      if (skipped) return;
      if (tag === 'pPr') settings++;
      else if (tag === 'p') paragraphs.push('');
      else if (tag === 'r') {
        run++;
        hidden = false;
      } else if (tag === 'tr') rows.push([]);
      else if (tag === 'tc') blocks.push([]);
      else if (tag === 't') writing = true;
      // Paragraph settings name tab stops and marks with the same tags.
      else if (!run || settings) return;
      else if (tag === 'tab') append('\t');
      else if (tag === 'cr') append('\n');
      else if (tag === 'br' && !/^(?:page|column)$/.test(attribute(attributes, 'type')))
        append('\n');
      else if (tag === 'noBreakHyphen') append('-');
      else if (tag === 'vanish') hidden = !/^(?:0|false|off)$/.test(attribute(attributes, 'val'));
      else if (tag === 'sym')
        append(symbol(attribute(attributes, 'font'), attribute(attributes, 'char')));
    },
    text(value) {
      if (writing) append(value);
    },
    close(tag) {
      if (tag === 'Fallback' || tag === 'moveFrom') return void skipped--;
      if (skipped) return;
      if (tag === 'pPr') settings--;
      else if (tag === 't') writing = false;
      else if (tag === 'r') {
        run--;
        hidden = false;
      } else if (tag === 'p') {
        for (const line of paragraphs.pop().split('\n')) if (!emit(line.trimEnd())) return false;
      } else if (tag === 'tc') {
        const cell = oneLine(blocks.pop().join(' '));
        rows.at(-1)?.push(cell);
      } else if (tag === 'tr') return emit(rows.pop().join(' | '));
    },
  });
  if (budget.cut) body.pop();
  return { unit: 'line', parts: body, ...(budget.cut && { cut: true }) };
}

/** Visible sheets with their nonempty rows, as `A: text | C: text`. */
export async function workbookText(bytes, limits = officeLimits) {
  const parts = await openParts(bytes, limits);
  const workbook = await parts.main();
  const links = await parts.links(workbook);
  const part = (type) => links.find((link) => link.type === type)?.part ?? '';
  const listed = [];
  let date1904 = false;
  await parts.parse(workbook, {
    open(tag, attributes) {
      if (tag === 'workbookPr') date1904 = /^(?:1|true)$/.test(attributes.date1904);
      else if (tag === 'sheet') {
        const id = relationship(attributes, 'id');
        const link = links.find((item) => item.id === id && item.type === 'worksheet');
        if (link)
          listed.push({
            name: attributes.name,
            part: link.part,
            hidden: /hidden$/i.test(attributes.state ?? ''),
          });
      }
    },
  });

  const strings = [];
  let writing = false;
  let phonetic = 0;
  await parts.parse(part('sharedStrings'), {
    open(tag) {
      if (tag === 'si') strings.push('');
      else if (tag === 'rPh') phonetic++;
      else if (tag === 't') writing = !phonetic;
    },
    text(value) {
      if (writing) strings[strings.length - 1] += value;
    },
    close(tag) {
      if (tag === 'rPh') phonetic--;
      else if (tag === 't') writing = false;
    },
  });

  const formats = new Map(builtInFormats);
  const styles = [];
  let cellStyles = false;
  await parts.parse(part('styles'), {
    open(tag, attributes) {
      if (tag === 'numFmt') formats.set(Number(attributes.numFmtId), attributes.formatCode ?? '');
      else if (tag === 'cellXfs') cellStyles = true;
      else if (tag === 'xf' && cellStyles) styles.push(Number(attributes.numFmtId ?? 0));
    },
    close(tag) {
      if (tag === 'cellXfs') cellStyles = false;
    },
  });

  const budget = textBudget(limits);
  const sheets = [];
  let uncalculated = 0;
  for (const { name, part, hidden } of listed) {
    if (hidden || budget.cut) continue;
    const rows = [];
    let row = 0;
    let column = 0;
    let cells = [];
    let cell = null;
    sheets.push({ name, rows });
    const found = await parts.parse(part, {
      open(tag, attributes) {
        if (tag === 'row') {
          row = Number(attributes.r) || row + 1;
          column = 0;
          cells = [];
        } else if (tag === 'c') {
          const letters = /^[A-Z]+/.exec(attributes.r ?? '')?.[0];
          column = letters
            ? [...letters].reduce((sum, letter) => sum * 26 + letter.charCodeAt(0) - 64, 0)
            : column + 1;
          cell = { type: attributes.t, style: Number(attributes.s ?? 0), text: '', formula: false };
        } else if (tag === 'f' && cell) cell.formula = true;
        else if (tag === 'rPh') phonetic++;
        else if ((tag === 'v' || tag === 't') && cell) writing = !phonetic;
      },
      text(value) {
        if (writing && cell) cell.text += value;
      },
      close(tag) {
        if (tag === 'v' || tag === 't') writing = false;
        else if (tag === 'rPh') phonetic--;
        else if (tag === 'c' && cell) {
          const { type, style, text, formula } = cell;
          cell = null;
          let shown = text;
          if (type === 's') shown = strings[Number(text)] ?? '';
          else if (type === 'b') shown = text === '1' ? 'TRUE' : 'FALSE';
          else if ((!type || type === 'n') && text) {
            const number = Number(text);
            if (Number.isFinite(number))
              shown = displayedNumber(number, formats.get(styles[style]), date1904);
          }
          if (formula && !text && type !== 'str') {
            uncalculated++;
            shown = '(not calculated)';
          }
          shown = oneLine(shown);
          if (!shown) return;
          let letters = '';
          for (let rest = column; rest > 0; rest = Math.floor((rest - 1) / 26))
            letters = String.fromCharCode(65 + ((rest - 1) % 26)) + letters;
          cells.push(`${letters}: ${shown}`);
        } else if (tag === 'row' && cells.length) {
          const line = cells.join(' | ');
          if (!budget.add(line)) return false;
          rows.push([row, line]);
        }
      },
    });
    if (!found) throw new UnreadableDocument(damaged);
  }
  const hidden = listed.filter((sheet) => sheet.hidden).length;
  return {
    unit: 'row',
    sheets,
    ...(hidden && { hidden }),
    ...(uncalculated && { uncalculated }),
    ...(budget.cut && { cut: true }),
  };
}

/**
 * Text of a Word document or a workbook, or the reason it has none.
 * @param {Buffer} bytes @param {string} type
 * @returns {Promise<{reason?:string, unit?:string, parts?:string[], sheets?:{name:string, rows:[number, string][]}[], hidden?:number, uncalculated?:number, cut?:boolean}>}
 */
export async function officeText(bytes, type, limits = officeLimits) {
  try {
    return await (type === 'xlsx' ? workbookText : wordText)(bytes, limits);
  } catch (error) {
    return { reason: error instanceof UnreadableDocument ? error.message : damaged };
  }
}
