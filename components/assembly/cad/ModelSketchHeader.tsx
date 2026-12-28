import { useState, type ReactNode } from 'react';
import { ChevronDown, ChevronUp, X, type LucideIcon } from 'lucide-react';
import Select from '../../Select';
import { PlaneIcon, SketchIcon } from './ModelSketchIcons';
import type { ModelCadSketchPlane } from './ModelCadSketchPanel';
import styles from './ModelFeatureWorkspace.module.css';

export const sketchPlanes = ['XY', 'XZ', 'YZ'] as const;

export function FoldToolSettings() {
  const [open, setOpen] = useState(true);
  const label = open ? 'Collapse tool settings' : 'Expand tool settings';
  const Arrow = open ? ChevronUp : ChevronDown;
  return (
    <button
      type="button"
      className={'icon-button ' + styles.fold}
      aria-label={label}
      title={label}
      aria-expanded={open}
      onClick={() => setOpen(!open)}
    >
      <Arrow size={15} aria-hidden />
    </button>
  );
}

export default function ModelSketchHeader({
  tools,
  icon: Icon = SketchIcon,
  title,
  plane,
  onPlane,
  disabled,
  collapsible = true,
  closeLabel,
  closeDisabled,
  onClose,
}: {
  tools?: ReactNode;
  icon?: LucideIcon;
  title: string;
  plane?: ModelCadSketchPlane;
  onPlane?: (plane: ModelCadSketchPlane) => void;
  disabled?: boolean;
  collapsible?: boolean;
  closeLabel: string;
  closeDisabled?: boolean;
  onClose: () => void;
}) {
  return (
    <header className={'editor-dock-header ' + styles.heading}>
      {tools ? (
        <div className={'editor-toolbar ' + styles.headerTools} role="group" aria-label={title}>
          {tools}
        </div>
      ) : (
        <h2>
          <Icon size={18} aria-hidden />
          <span>{title}</span>
        </h2>
      )}
      {plane &&
        (onPlane ? (
          <Select
            label="Profile plane"
            value={plane}
            disabled={disabled}
            triggerClassName={styles.plane}
            icon={<PlaneIcon plane={plane} />}
            options={sketchPlanes.map((value) => ({
              value,
              label: value,
              icon: <PlaneIcon plane={value} />,
            }))}
            onChange={(value) => onPlane(value as ModelCadSketchPlane)}
          />
        ) : (
          <span className={styles.fixedPlane}>
            <PlaneIcon plane={plane} />
            {plane}
          </span>
        ))}
      {collapsible && <FoldToolSettings key={title} />}
      <button
        type="button"
        className="icon-button"
        aria-label={closeLabel}
        title={closeLabel}
        disabled={closeDisabled}
        onClick={onClose}
      >
        <X size={15} aria-hidden />
      </button>
    </header>
  );
}
