import {
  convertQuantity,
  formatFixedQuantity,
  quantityUnits,
} from '../../../components/quantity-units';

const scientific = new Intl.NumberFormat('en', {
  notation: 'scientific',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

export function formatQuantity(value: number, unit: string, scaleValue = value) {
  const units = quantityUnits(unit);
  const source = units.find(({ label }) => label === unit)!;
  const target =
    units.find((option) => {
      const magnitude = convertQuantity(Math.abs(scaleValue), source, option);
      return magnitude >= 1 && magnitude < 1000;
    }) ?? source;
  const converted = convertQuantity(value, source, target);
  const magnitude = Math.abs(converted);
  const formatted =
    (magnitude > 0 && magnitude < 0.005) || magnitude >= 1e6
      ? scientific.format(converted)
      : formatFixedQuantity(converted);
  return `${formatted} ${target.label}`;
}
