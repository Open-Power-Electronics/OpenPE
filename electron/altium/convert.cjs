const { boardRecords } = require('./pcb-records.cjs');
const { boardSource } = require('./board.cjs');
const { schematicFiles } = require('./schematic.cjs');

function convert(stem, documents) {
  const stats = { sheets: 0, symbols: 0, pins: 0, wires: 0 };
  const notes = new Map();
  const warning = (message) => notes.set(message, (notes.get(message) || 0) + 1);
  const ctx = { stem, stats, warning, symbols: new Map(), packages: new Map() };
  const sheets = documents.filter((d) => d.kind === 'schdoc');
  const boards = documents.filter((d) => d.kind === 'pcbdoc');
  if (!sheets.length && !boards.length) throw new Error('No AD design documents found.');
  if (boards.length > 1)
    throw new Error(
      'Choose one PcbDoc and its SchDoc files together. A project can contain only one board.',
    );
  if (sheets.length > 31) throw new Error('Choose at most 31 sheets plus one board.');
  stats.sheets = sheets.length;
  const board = boards[0] && boardRecords(boards[0].bytes, warning);
  for (const c of board?.components ?? []) {
    const ref = c.SOURCEDESIGNATOR || c.DESIGNATOR;
    if (ref && c.PATTERN) ctx.packages.set(ref, c.PATTERN);
  }
  const entry = stem + '.kicad_pro';
  const files = [
    {
      name: entry,
      source: JSON.stringify({ meta: { filename: entry, version: 1 } }, null, 2) + '\n',
    },
    ...schematicFiles(sheets, ctx),
  ];
  if (board) files.push({ name: stem + '.kicad_pcb', source: boardSource(board, ctx) });
  if (board && sheets.length && stats.linked < stats.footprints)
    warning('Unmatched footprints remain board-only');
  if (new Set(files.map((f) => f.name.toLowerCase())).size !== files.length)
    throw new Error('Generated sheet name conflict.');
  const warnings = Array.from(notes, ([msg, count]) =>
    count > 1 ? msg + ' (' + count + ')' : msg,
  );
  return { bundle: { entry, files }, stats, warnings };
}
module.exports = { convert };
