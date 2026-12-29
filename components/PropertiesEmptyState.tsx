import type { LucideIcon } from 'lucide-react';

export const propertyHints = {
  schematic: 'Select a component or label to inspect its properties.',
  wire: 'Double-click the wire to see its length.',
  layout: 'Select a footprint, track, via or zone to inspect its properties.',
  assembly: 'Select the board, a component or a CAD solid to inspect its properties.',
  annotate: 'Exit annotation mode to inspect properties.',
};

export default function PropertiesEmptyState({
  icon: Icon,
  children,
}: {
  icon: LucideIcon;
  children: string;
}) {
  return (
    <div className="properties-empty-state" role="img" aria-label={children}>
      <Icon size={28} aria-hidden="true" />
    </div>
  );
}
