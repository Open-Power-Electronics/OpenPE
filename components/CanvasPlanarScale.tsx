import { canvasScaleLength } from '@/lib/canvas-measurement';

export default function CanvasPlanarScale({
  unitsPerPixel,
  label,
}: {
  unitsPerPixel: number;
  label: string;
}) {
  if (!(unitsPerPixel > 0) || !Number.isFinite(unitsPerPixel)) return null;
  const length = canvasScaleLength(unitsPerPixel);
  return (
    <div className="canvas-planar-scale" role="img" aria-label={`${label}: ${length} mm`}>
      <span className="canvas-planar-scale-line" style={{ width: length / unitsPerPixel }} />
      {length} mm
    </div>
  );
}
