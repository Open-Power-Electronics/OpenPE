const maximumOutlineItems = 256;
const searchBatchSize = 24;
const maximumMatches = 128;
const maximumSearchText = 256_000;

export async function libraryPdfOutline(document) {
  const entries = [];
  let visited = 0;
  async function visit(items, depth) {
    if (depth >= 12) return;
    for (const item of items ?? []) {
      if (++visited > maximumOutlineItems) return;
      const destination =
        typeof item.dest === 'string' ? await document.getDestination(item.dest) : item.dest;
      const ref = Array.isArray(destination) ? destination[0] : null;
      let index = -1;
      if (Number.isInteger(ref)) index = ref;
      else if (ref && typeof ref === 'object')
        index = await document.getPageIndex(ref).catch(() => -1);
      const title = item.title?.trim().slice(0, 240);
      const linked = Boolean(title && index >= 0 && index < document.numPages);
      if (linked) entries.push({ title, page: index + 1, depth });
      await visit(item.items, depth + Number(linked));
    }
  }
  await visit(await document.getOutline(), 0);
  return { entries };
}

function textRectangle(item, viewport) {
  const [a, b, c, d, x, y] = item.transform;
  const advance = Math.hypot(a, b) || 1;
  const rise = Math.hypot(c, d) || 1;
  const dx = (a * item.width) / advance;
  const dy = (b * item.width) / advance;
  const hx = (c * item.height) / rise;
  const hy = (d * item.height) / rise;
  const corners = [
    [x, y],
    [x + dx, y + dy],
    [x + hx, y + hy],
    [x + dx + hx, y + dy + hy],
  ].map(([px, py]) => viewport.convertToViewportPoint(px, py));
  const xs = corners.map(([px]) => px / viewport.width);
  const ys = corners.map(([, py]) => py / viewport.height);
  const left = Math.max(0, Math.min(...xs));
  const top = Math.max(0, Math.min(...ys));
  const width = Math.min(1, Math.max(...xs)) - left;
  const height = Math.min(1, Math.max(...ys)) - top;
  return width > 0 && height > 0 ? [left, top, width, height] : undefined;
}

export async function searchLibraryPdf(document, start, query) {
  const matches = [];
  const last = Math.min(start + searchBatchSize - 1, document.numPages);
  const needle = query.toLowerCase();
  let truncated = false;
  for (let number = start; number <= last; number++) {
    const page = await document.getPage(number);
    try {
      const viewport = page.getViewport({ scale: 1 });
      const { items } = await page.getTextContent();
      const runs = [];
      let text = '';
      let folded = '';
      for (const item of items) {
        if (!('str' in item) || !item.str) continue;
        if (folded.length + item.str.length > maximumSearchText) {
          truncated = true;
          break;
        }
        const start = folded.length;
        text += item.str + ' ';
        folded += item.str.toLowerCase() + ' ';
        runs.push({ start, end: folded.length - 1, item });
      }
      let runIndex = 0;
      for (
        let index = folded.indexOf(needle);
        index >= 0;
        index = folded.indexOf(needle, index + needle.length)
      ) {
        if (matches.length === maximumMatches)
          return {
            matches,
            nextPage: number < document.numPages ? number + 1 : null,
            truncated: true,
          };
        while (runs[runIndex]?.end <= index) runIndex++;
        const boxes = [];
        for (let i = runIndex; i < runs.length && runs[i].start < index + needle.length; i++) {
          const box = textRectangle(runs[i].item, viewport);
          if (box) boxes.push(box);
          if (boxes.length === 16) break;
        }
        matches.push({
          page: number,
          text: text.slice(Math.max(0, index - 30), index + needle.length + 36).trim(),
          boxes,
        });
      }
    } finally {
      page.cleanup();
    }
  }
  return { matches, nextPage: last < document.numPages ? last + 1 : null, truncated };
}
