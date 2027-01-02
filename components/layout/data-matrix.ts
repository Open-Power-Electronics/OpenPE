import { datamatrix, type DrawingContext } from '@bwip-js/generic';

type Matrix = { columns: number; rows: number; pixels: Uint8Array };

function unexpected(): never {
  throw new Error('Unable to display native PCB Data Matrix.');
}

// The named encoder supports a drawing context and emits closed outlines.
// At scale 1 each module spans two units. Recover the exact module grid by
// toggling coverage on vertical boundaries, including the closing edge.
function encode(text: string, format: 'square' | 'rectangle') {
  let columns: number, rows: number, cells: Uint8Array;
  const drawing: DrawingContext<Matrix> = {
    scale: () => null,
    init(width, height) {
      if (width % 2 || height % 2) unexpected();
      columns = width / 2;
      rows = height / 2;
      cells = new Uint8Array(columns * rows);
    },
    polygon(points) {
      let y = points[points.length - 1][1] / 2;
      for (const [px, py] of points) {
        if (px % 2 || py % 2) unexpected();
        const x = px / 2;
        const next = py / 2;
        if (x < columns)
          for (let i = Math.min(y, next); i < Math.max(y, next); i++) cells[i * columns + x] ^= 1;
        y = next;
      }
    },
    fill() {},
    end() {
      for (let row = 0; row < rows; row++)
        for (let i = row * columns + 1; i < (row + 1) * columns; i++) cells[i] ^= cells[i - 1];
      return { columns, rows, pixels: cells };
    },
    measure: unexpected,
    text: unexpected,
    line: unexpected,
    ellipse: unexpected,
    hexagon: unexpected,
  };
  const options = { bcid: 'datamatrix', text, format, scale: 1 };
  return datamatrix(options, drawing) || unexpected();
}

export function dataMatrix(text: string) {
  const square = encode(text, 'square');
  try {
    const rectangle = encode(text, 'rectangle');
    if (rectangle.pixels.length <= square.pixels.length) return rectangle;
  } catch {
    // Longer payloads fit only the verified square symbol set.
  }
  return square;
}
