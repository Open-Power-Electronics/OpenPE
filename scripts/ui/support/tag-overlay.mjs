import assert from 'node:assert/strict';

// Inspect the sample board's pads in the same SVG layer as their traces.
export async function checkTagPadEdges(layer, base, ink) {
  const pads = await layer.evaluate((root) => {
    const bases = new Map(
      [...root.querySelectorAll('[data-tag-pad-base]')].map((p) => [p.dataset.tagPadBase, p]),
    );
    const interiors = [...root.querySelectorAll('[data-tag-pad]')];
    return {
      count: bases.size,
      pairs: interiors.map((p) => {
        const outer = bases.get(p.dataset.tagPad);
        const a = outer.getBBox();
        const b = p.getBBox();
        return {
          base: outer.getAttribute('fill'),
          ink: getComputedStyle(p).fill,
          inset: b.width > 0 && b.height > 0 && b.width < a.width && b.height < a.height,
          overlay: p.closest('[data-tag-overlay]') === root.querySelector('[data-tag-overlay]'),
        };
      }),
    };
  });
  assert.ok(pads.count > 0);
  assert.deepEqual(pads.pairs, Array(pads.count).fill({ base, ink, inset: true, overlay: true }));
}
