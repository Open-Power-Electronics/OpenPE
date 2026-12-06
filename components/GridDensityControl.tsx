import type { ReactNode } from 'react';
import { Grid3X3 } from 'lucide-react';
import type { Appearance } from '@/lib/appearance';
import { layoutGridSpacingOptions } from '@/lib/layout-grid';
import { gridSpacingOptions } from '@/lib/schematic-layers';
import Select from './Select';

const gridPreferences = {
  canvas: { key: 'gridSpacing', options: gridSpacingOptions },
  layout: { key: 'layoutGridSpacing', options: layoutGridSpacingOptions },
  '3d': { key: 'modelGridSpacing', options: gridSpacingOptions },
} as const;

export type GridView = keyof typeof gridPreferences;
export type GridDensitySettings = {
  spacing: number;
  visible: boolean;
  options: readonly number[];
  onChange: (spacing: number | null) => void;
  active?: boolean;
  disabled?: boolean;
};

export function editorGridSettings(
  view: GridView,
  appearance: Appearance,
  update: (next: Appearance) => void,
): GridDensitySettings {
  const { key, options } = gridPreferences[view];
  return {
    spacing: appearance[key],
    visible: appearance.schematicLayers.grid,
    options,
    onChange(value) {
      const spacing = options.find((option) => option === value);
      if (value !== null && spacing === undefined) return;
      update({
        ...appearance,
        [key]: spacing ?? appearance[key],
        schematicLayers: { ...appearance.schematicLayers, grid: value !== null },
      });
    },
  };
}

export default function GridDensityControl({
  label = 'Grid density',
  spacing,
  visible,
  options,
  onChange,
  active,
  disabled,
  children,
}: GridDensitySettings & { label?: string; children?: ReactNode }) {
  return (
    <span className="grid-density">
      <Select
        label={label}
        icon={<Grid3X3 size={14} aria-hidden="true" />}
        showChevron={false}
        popupClassName="grid-density-popup"
        popupPlacement="top-end"
        popupAnchor=".status-bar"
        popupBoundary=".editor-drawing-region, .file-editor-surface"
        popupMatchWidth="content"
        active={active}
        disabled={disabled}
        value={visible ? String(spacing) : 'off'}
        options={[
          ...options.map((option) => ({ value: String(option), label: `${option} mm` })),
          { value: 'off', label: 'Off' },
        ]}
        onChange={(value) => onChange(value === 'off' ? null : Number(value))}
      />
      {children}
    </span>
  );
}
