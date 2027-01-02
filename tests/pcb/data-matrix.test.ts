import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as bwip from '@bwip-js/generic';
import { dataMatrix } from '../../components/layout/data-matrix';

test('Data Matrix previews preserve every cell and prefer rectangles on equal area', () => {
  // The named "raw" draws a raw barcode. The classic default API returns
  // the binary grids that older previews used directly.
  const { raw: rawBarcode } = (bwip as typeof bwip & { default: typeof bwip }).default;
  for (const [text, format] of [
    ['A', 'square'],
    [' A123 !#%', 'square'],
    ['OPENPE 1234', 'rectangle'],
    ['Q'.repeat(65), 'rectangle'],
    ['9'.repeat(128), 'square'],
  ]) {
    const [raw] = rawBarcode('datamatrix', text, 'format=' + format);
    assert.ok('pixs' in raw);
    const { columns, rows, pixels } = dataMatrix(text);
    assert.equal(columns, raw.pixx);
    assert.equal(rows, raw.pixy);
    assert.deepEqual([...pixels], raw.pixs);
  }
});
