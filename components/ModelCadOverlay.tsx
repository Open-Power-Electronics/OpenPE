import ModelSketchOverlay, { type createSketchProjection } from './ModelSketchOverlay';
import ModelExtrusionHandle from './ModelExtrusionHandle';
import type { useModelCadTools } from './useModelCadTools';

/** One set of interactive sketch labels and depth handles for both CAD editors. */
export default function ModelCadOverlay({
  cad,
  projection,
  active,
}: {
  cad: ReturnType<typeof useModelCadTools>;
  projection: ReturnType<typeof createSketchProjection>;
  active: boolean;
}) {
  const { sketch, ruler, sketchInput } = cad;
  if (sketch?.phase === 'sketch')
    return (
      <ModelSketchOverlay
        projection={projection}
        sketch={sketch}
        measurement={ruler.overlay}
        onEditDimension={
          cad.tool === 'machine' || sketch.canAdjust || sketch.editing === 'adjust'
            ? (key) => {
                ruler.close();
                cad.showSettings();
                requestAnimationFrame(() => sketchInput.current?.editDimension?.(key));
              }
            : undefined
        }
      />
    );
  if (active && sketch?.phase === 'extrude' && sketch.extrusion)
    return (
      <ModelExtrusionHandle
        projection={projection}
        depth={sketch.extrusion.depth}
        input={cad.depthInput}
      />
    );
  return null;
}
