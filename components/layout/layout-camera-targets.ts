export type LayoutTrackTarget = Readonly<{ node: SVGLineElement; width: number }>;
export type LayoutCameraTrackTargets = ReturnType<typeof createLayoutCameraTrackTargets>;

/** One registry per editor. Only committed callback refs publish a node. Changes
 * to width reattach the ref, while coordinate-only updates keep the same node.
 * The camera borrows the live set for zoom and only visits additions on drag. */
export function createLayoutCameraTrackTargets() {
  const mounted = new Set<LayoutTrackTarget>();
  let pending = new Set<LayoutTrackTarget>();
  return {
    attach(node: SVGLineElement, width: number) {
      const target = { node, width };
      mounted.add(target);
      pending.add(target);
      return () => {
        mounted.delete(target);
        pending.delete(target);
      };
    },
    bind(): ReadonlySet<LayoutTrackTarget> {
      pending.clear();
      return mounted;
    },
    get hasAdditions() {
      return pending.size !== 0;
    },
    takeAdditions(): ReadonlySet<LayoutTrackTarget> {
      const additions = pending;
      pending = new Set();
      return additions;
    },
  };
}
