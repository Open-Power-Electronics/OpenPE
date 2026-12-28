import { Euler, Vector3 } from 'three';
import type { ModelCadDisplayEdge, ModelCadSurface } from './model-cad-boundaries';
import type { ModelCadObject, ModelCadVector } from '@/lib/assembly/cad/geometry';
import type { ModelCadSelectableFace } from './model-cad-faces';
import { PropertyRow } from '../../layout/LayoutPropertyFields';
import styles from './ModelCadEntityDetails.module.css';

type Entity = ModelCadDisplayEdge | ModelCadSelectableFace | ModelCadSurface;
const number = (value: number) => value.toFixed(3).replace(/^-0\.000$/, '0.000');
const length = (mm: number) => `${number(mm)} mm`;
const area = (mm2: number) => `${number(mm2)} mm²`;

function capArea(body: ModelCadObject) {
  if (body.kind === 'cylinder' || body.kind === 'cone' || body.profile?.kind === 'circle')
    return Math.PI * (body.size.x / 2) ** 2;
  if (body.profile?.kind !== 'polygon') return body.size.x * body.size.y;
  const { points } = body.profile;
  const twiceArea = points.reduce((sum, a, i) => {
    const b = points[(i + 1) % points.length];
    return sum + a.x * b.y - a.y * b.x;
  }, 0);
  return Math.abs(twiceArea) / 2;
}

function Coordinates({ rows, unit }: { rows: [string, ModelCadVector][]; unit?: string }) {
  return (
    <table className={styles.coordinates} aria-label={unit ? 'Assembly coordinates' : 'Direction'}>
      <thead>
        <tr>
          <th scope="col">{unit}</th>
          <th scope="col">X</th>
          <th scope="col">Y</th>
          <th scope="col">Z</th>
        </tr>
      </thead>
      <tbody>
        {rows.map(([label, point]) => (
          <tr key={label}>
            <th scope="row">{label}</th>
            <td>{number(point.x)}</td>
            <td>{number(point.y)}</td>
            <td>{number(point.z)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Native Assembly axes, before the viewport's Y reflection. */
export default function ModelCadEntityDetails({
  body,
  entity,
}: {
  body: ModelCadObject;
  entity: Entity;
}) {
  const { x, y, z } = body.rotation;
  const rad = Math.PI / 180;
  const rotation = new Euler(x * rad, y * rad, z * rad, 'XYZ');
  const direction = (p: ModelCadVector) => new Vector3(p.x, p.y, p.z).applyEuler(rotation);
  const position = (p: ModelCadVector) => direction(p).add(body.position);
  const axis = direction({ x: 0, y: 0, z: 1 });
  if (entity.kind === 'surface') {
    return (
      <>
        <PropertyRow label="Approx. area" value={area(entity.areaMm2)} />
        {entity.normal && <Coordinates rows={[['Normal', direction(entity.normal)]]} />}
      </>
    );
  }
  if (entity.kind === 'curve')
    return <PropertyRow label="Approx. length" value={length(entity.lengthMm)} />;
  if (entity.kind === 'line') {
    const start = position(entity.start),
      end = position(entity.end);
    return (
      <>
        <PropertyRow label="Length" value={length(start.distanceTo(end))} />
        <Coordinates
          unit="mm"
          rows={[
            ['Start', start],
            ['End', end],
          ]}
        />
      </>
    );
  }
  if (entity.kind === 'circle' || entity.kind === 'arc') {
    const sweep = entity.kind === 'circle' ? 2 * Math.PI : entity.sweep;
    return (
      <>
        <PropertyRow label="Radius" value={length(entity.radiusMm)} />
        <PropertyRow label="Diameter" value={length(2 * entity.radiusMm)} />
        <PropertyRow label="Length" value={length(sweep * entity.radiusMm)} />
        {sweep < 2 * Math.PI && (
          <PropertyRow label="Angle" value={Number((sweep / rad).toFixed(3)) + '°'} />
        )}
        <Coordinates unit="mm" rows={[['Center', position(entity.center)]]} />
      </>
    );
  }
  if (entity.kind === 'sphere') {
    return (
      <>
        <PropertyRow label="Diameter" value={length(2 * entity.radiusMm)} />
        <PropertyRow label="Area" value={area(4 * Math.PI * entity.radiusMm ** 2)} />
        <Coordinates rows={[['Center', new Vector3().copy(body.position)]]} />
      </>
    );
  }
  if ('radiusMm' in entity) {
    const sideArea =
      Math.PI *
      entity.radiusMm *
      (entity.kind === 'cone' ? Math.hypot(entity.radiusMm, body.size.z) : 2 * body.size.z);
    return (
      <>
        <PropertyRow label="Area" value={area(sideArea)} />
        <PropertyRow label="Radius" value={length(entity.radiusMm)} />
        <PropertyRow label="Height" value={length(body.size.z)} />
        <Coordinates rows={[['Axis', axis]]} />
      </>
    );
  }
  const faceArea =
    entity.kind === 'cap'
      ? capArea(body)
      : Math.hypot(entity.end.x - entity.start.x, entity.end.y - entity.start.y) * body.size.z;
  const normal =
    entity.kind === 'cap'
      ? axis.multiplyScalar(entity.side === 'top' ? 1 : -1)
      : direction(entity.normal);
  return (
    <>
      <PropertyRow label="Area" value={area(faceArea)} />
      <Coordinates rows={[['Normal', normal]]} />
    </>
  );
}
