const coordinateFormat = new Intl.NumberFormat('en', {
  maximumFractionDigits: 3,
  useGrouping: false,
});

export function padLabel(reference: string, number: string) {
  return number ? `${reference}.${number}` : `${reference} (unnumbered pad)`;
}

export function viaLabel({ x, y }: { x: number; y: number }) {
  return `Via (${coordinateFormat.format(x)}, ${coordinateFormat.format(y)}) mm`;
}
