import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import LayoutTeardropSettings from '../../components/layout/LayoutTeardropSettings';
import { uid } from '../../lib/circuit';
import { defaultTeardropParameters } from '../../lib/pcb/teardrop-geometry';
import { copperBoard } from '../fixtures/copper-fill';

test('Teardrops defaults to all nets and shows the selected net, type and shape as text', () => {
  const board = copperBoard();
  const render = (netId?: string) =>
    renderToStaticMarkup(
      createElement(LayoutTeardropSettings, {
        id: 'tool-settings',
        board,
        netId,
        onNetChange: () => assert.fail('Unexpected net change'),
        active: true,
        sourcePending: false,
        syncBlocked: false,
        pending: false,
        onClose: () => assert.fail('Unexpected close'),
        onCommit: () => assert.fail('Unexpected edit'),
      }),
    );
  const empty = render();
  assert.match(empty, /<aside [^>]*class="layout-tool-settings editor-tool-sheet"/);
  assert.doesNotMatch(empty, /<header/);
  assert.deepEqual(
    Array.from(empty.matchAll(/class="layout-field"><span>([^<]+)<\/span>/g), (match) => match[1]),
    ['Net', 'Type', 'Max length', 'Shape'],
  );
  assert.match(empty, /aria-label="Teardrop net" aria-description="All nets"/);
  assert.match(empty, /aria-label="Teardrop connections" aria-description="Pads \+ vias"/);
  assert.doesNotMatch(empty, /select-leading-icon/);
  assert.deepEqual(
    Array.from(empty.matchAll(/data-label="([^"]+)"/g), (match) => match[1]),
    ['Curved', 'Straight'],
  );
  assert.doesNotMatch(empty, /<dialog|<small|aria-label="Teardrop action"|type="checkbox"|Preview/);
  assert.match(empty, /aria-label="Add teardrops" aria-description="All nets"/);
  assert.match(empty, /aria-label="Add teardrops"[^>]*><svg [^>]*lucide-plus/);
  assert.doesNotMatch(empty, />Add</);
  assert.equal(empty.match(/data-quantity-value/g)?.length, 1);
  assert.match(empty, /aria-label="Teardrop shape" aria-description="Curved"/);

  const picked = render(board.nets[1].id);
  assert.match(picked, /aria-label="Teardrop net" aria-description="Signal"/);
  assert.match(picked, /<bdi class="select-value" title="Signal">Signal<\/bdi>/);
  assert.match(picked, /aria-label="Add teardrops" aria-description="Signal"[^>]*><svg /);

  board.vias = board.nets.map(({ id }, index) => ({
    id: uid(),
    netId: id,
    x: 5 + index * 20,
    y: 10,
    diameter: 1.6,
    drill: 0.4,
    teardrops: {
      ...defaultTeardropParameters,
      enabled: true,
      curvedEdges: false,
      maxLength: index ? 0.8 : 0.6,
    },
  }));
  const selected = render(board.nets[1].id);
  assert.match(selected, /aria-label="Replace teardrops" aria-description="Signal"/);
  assert.match(selected, /<span>Action<\/span>/);
  assert.match(selected, /aria-label="Teardrop action" aria-description="Replace"/);
  assert.match(selected, /aria-label="Max length \(mm\)"[^>]*value="0.8"/);
  assert.match(selected, /aria-label="Teardrop shape" aria-description="Straight"/);
  assert.doesNotMatch(selected, /select-leading-icon/);
  const mixed = render();
  assert.match(mixed, /aria-label="Max length \(mm\)"[^>]*value="1"/);
  assert.match(mixed, /aria-label="Teardrop shape" aria-description="Curved"/);
});
