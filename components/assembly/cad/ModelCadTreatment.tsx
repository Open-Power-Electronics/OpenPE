'use client';
import { ChamferProfileIcon, FilletProfileIcon } from './ModelSketchIcons';
import Select from '../../Select';

export const edgeTreatments = [
  { value: 'fillet', label: 'Fillet', Icon: FilletProfileIcon },
  { value: 'chamfer', label: 'Chamfer', Icon: ChamferProfileIcon },
] as const;
export type Treatment = (typeof edgeTreatments)[number]['value'];

const treatments = edgeTreatments.map(({ value, label, Icon }) => ({
  value,
  label,
  icon: <Icon size={16} aria-hidden />,
}));

export default function ModelCadTreatment({
  label,
  value,
  disabled,
  onChange,
  toolbar = false,
  hint = label,
}: {
  label: string;
  value?: Treatment;
  disabled: boolean;
  onChange: (kind: Treatment) => void;
  toolbar?: boolean;
  hint?: string;
}) {
  const current = treatments.find((item) => item.value === value) ?? treatments[0];
  const select = (
    <Select
      label={label}
      hint={hint}
      placeholder={hint}
      value={value ?? ''}
      disabled={disabled}
      compact={toolbar}
      iconOnly={toolbar}
      showChevron={!toolbar}
      icon={toolbar ? current.icon : undefined}
      options={treatments}
      onChange={(kind) => {
        if (kind === 'fillet' || kind === 'chamfer') onChange(kind);
      }}
    />
  );
  return toolbar ? (
    <div className="tool-menu">{select}</div>
  ) : (
    <label className="layout-field">
      <span>Type</span>
      {select}
    </label>
  );
}
