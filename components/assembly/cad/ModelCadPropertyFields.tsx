import type { ComponentProps, ReactNode } from 'react';
import { type ModelCadObject } from '@/lib/assembly/cad/geometry';
import ColorField from '../../ColorField';
import { PropertySelect } from '../../layout/LayoutPropertyFields';
import styles from './ModelCadPanel.module.css';

export function SolidIdentity({
  name,
  footprints,
  footprintId,
  disabled,
  onLink,
}: {
  name: ReactNode;
  footprints?: ComponentProps<typeof PropertySelect>['options'];
  footprintId?: string;
  disabled: boolean;
  onLink: (id: string) => void;
}) {
  return (
    <section className="layout-property-section" aria-label="Solid identity">
      {name}
      {footprints && footprints.length > 1 && (
        <PropertySelect
          displayLabel="Footprint"
          label="Linked footprint"
          hint="Use linked solids in Assembly in place of the footprint’s STEP models"
          value={footprintId ?? ''}
          options={footprints}
          popupMaxOptions={9}
          disabled={disabled}
          onChange={onLink}
        />
      )}
    </section>
  );
}

export function SolidAppearance({
  material,
  onMaterial,
  opacity,
  disabled,
  color,
}: {
  material: ModelCadObject['material'];
  onMaterial: (value: ModelCadObject['material']) => void;
  opacity: ReactNode;
  disabled: boolean;
  color: Omit<ComponentProps<typeof ColorField>, 'label' | 'hexLabel' | 'disabled' | 'resetLabel'>;
}) {
  return (
    <section className="layout-property-section" aria-label="Solid appearance">
      <PropertySelect
        displayLabel="Material"
        label="Solid material"
        value={material}
        options={[
          { value: 'aluminium', label: 'Aluminium' },
          { value: 'pmma', label: 'PMMA' },
          { value: 'plastic', label: 'Plastic' },
        ]}
        disabled={disabled}
        onChange={(value) => onMaterial(value as ModelCadObject['material'])}
      />
      {opacity}
      <div className={styles.colorField} role="group" aria-label="Color">
        <span>Color</span>
        <ColorField
          label="Solid color"
          hexLabel="Solid HEX color"
          disabled={disabled}
          resetLabel="Use material color"
          {...color}
        />
      </div>
    </section>
  );
}
