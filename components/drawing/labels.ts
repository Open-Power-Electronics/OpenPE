/** The atlas is private to one mounted editor. A whole shaped string occupies a
 * padded cell so kerning and fallback fonts match the browser. Cell boundaries
 * line up at every mip level. The alpha mask is independent of net/selection ink. */
export const atlasWidth = 2048;
export const atlasHeight = 1024;
export const atlasLevels = 5;
export const labelEm = 32;
export const labelHeight = 64;
const guard = 1 << (atlasLevels - 1);
export const labelInset = guard / 2;
export const labelHalfHeight = labelHeight / 2 - labelInset;

/** Keep both lines on a pad together. Bands only group the draw commands,
 * the largest actual em in each band decides when native SVG takes over. */
export function padLabelBand(lines: readonly { size: number }[]) {
  const size = Math.max(...lines.map((line) => line.size));
  return size <= 0.25 ? 0 : size <= 0.5 ? 1 : size <= 1 ? 2 : size <= 2 ? 3 : 4;
}

export type LabelBounds = { left: number; top: number; right: number; bottom: number };

export function outsideLabelView(
  box: LabelBounds,
  view: { x: number; y: number; width: number; height: number },
) {
  return (
    box.right < view.x ||
    box.left > view.x + view.width ||
    box.bottom < view.y ||
    box.top > view.y + view.height
  );
}

export type LabelBand = { index: number; count: number; scale: number };
export function visibleLabels(bands: readonly LabelBand[], pixel: number) {
  let count = 0;
  const active = [];
  for (const band of bands) {
    if (pixel < band.scale) break;
    count += band.count;
    active.push(band.index);
  }
  return { count, active };
}

export type LabelCell = { x: number; y: number; halfWidth: number };
export type LabelUpload = (
  level: number,
  x: number,
  y: number,
  width: number,
  height: number,
  pixels: Uint8Array<ArrayBuffer>,
) => void;

export function downsampleLabels(pixels: Uint8Array, width: number, height: number) {
  const next = new Uint8Array((width * height) / 4);
  let index = 0;
  for (let y = 0; y < height; y += 2)
    for (let x = 0; x < width; x += 2) {
      const i = y * width + x;
      next[index++] =
        (pixels[i] + pixels[i + 1] + pixels[i + width] + pixels[i + width + 1] + 2) >> 2;
    }
  return next;
}

export function createLabelAtlas(root: SVGSVGElement) {
  type Role = 'pad' | 'caption';
  const cells = { pad: new Map<string, LabelCell>(), caption: new Map<string, LabelCell>() };
  const fonts: Partial<Record<Role, string>> = {};
  let current: Role | undefined;
  let collapseSpaces = false;
  let context: OffscreenCanvasRenderingContext2D | null = null;
  let x = 0,
    y = 0;
  let dirty: { x: number; y: number } | undefined;
  function lookup(text: string, role: Role = 'pad'): LabelCell | undefined {
    if (!text || text.length > 128 || text.trim() !== text || /[\t\r\n]/.test(text)) return;
    if (!fonts[role]) {
      const sample = root.querySelector(
        role === 'pad'
          ? '[data-vector-label]'
          : 'text[data-pcb-layer]:not([font-weight], [font-family], [font-style])',
      );
      if (!sample) return;
      const style = getComputedStyle(sample);
      fonts[role] = style.fontWeight + ' ' + labelEm + 'px ' + style.fontFamily;
      if (role === 'caption') collapseSpaces = style.whiteSpaceCollapse === 'collapse';
    }
    // A normal SVG tspan collapses internal ASCII spaces. Keep other
    // whitespace-sensitive runs native, including pad and net names.
    if (role === 'caption' && collapseSpaces) text = text.replace(/ {2,}/g, ' ');
    if (/\s\s/.test(text)) return;
    const cached = cells[role].get(text);
    if (cached) return cached;
    if (!context) {
      context = new OffscreenCanvas(atlasWidth, atlasHeight).getContext('2d', {
        willReadFrequently: true,
      });
      if (!context) return;
      context.textAlign = 'center';
      context.textBaseline = 'alphabetic';
    }
    if (current !== role) {
      context.font = fonts[role];
      current = role;
    }
    const metrics = context.measureText(text);
    const baseline = (metrics.fontBoundingBoxAscent - metrics.fontBoundingBoxDescent) / 2;
    const span = Math.max(
      metrics.width / 2,
      metrics.actualBoundingBoxLeft,
      metrics.actualBoundingBoxRight,
    );
    const width = Math.ceil((2 * (span + guard)) / guard) * guard;
    if (
      !Number.isFinite(width + baseline) ||
      width > atlasWidth ||
      metrics.actualBoundingBoxAscent - baseline > labelHeight / 2 - guard / 2 ||
      metrics.actualBoundingBoxDescent + baseline > labelHeight / 2 - guard / 2
    )
      return;
    if (x + width > atlasWidth) {
      if (y + 2 * labelHeight > atlasHeight) return;
      y += labelHeight;
      x = 0;
    }
    const cell = { x: x + width / 2, y: y + labelHeight / 2, halfWidth: width / 2 };
    context.fillText(text, cell.x, cell.y + baseline);
    dirty ??= { x, y };
    x += width;
    cells[role].set(text, cell);
    return cell;
  }
  function upload(write: LabelUpload) {
    if (!context || !dirty) return;
    // Cells are mip-aligned. Only a batch that wraps needs complete rows.
    const top = dirty.y;
    const left = top === y ? dirty.x : 0;
    let width = top === y ? x - left : atlasWidth,
      height = y + labelHeight - top;
    const raw = context.getImageData(left, top, width, height).data;
    let alpha = new Uint8Array(width * height);
    for (let i = 0; i < alpha.length; i++) alpha[i] = raw[i * 4 + 3];
    for (let level = 0; level < atlasLevels; level++) {
      write(level, left >> level, top >> level, width, height, alpha);
      if (level + 1 < atlasLevels) alpha = downsampleLabels(alpha, width, height);
      width /= 2;
      height /= 2;
    }
    dirty = undefined;
  }
  return { lookup, caption: (text: string) => lookup(text, 'caption'), upload };
}
