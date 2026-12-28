export const renderSampleCounts = [8, 16, 32, 64, 128, 256, 512, 1024] as const;
export const renderScales = [0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3] as const;
export const lightRotations = Array.from({ length: 24 }, (_, i) => i * 15);
export const studioLamps = ['key', 'fill', 'rim'] as const;
type Lamp = (typeof studioLamps)[number];
export type RenderColor = 'background' | 'floor' | `${Lamp}Color`;
export type ModelRenderSettings = Readonly<
  {
    samples: number;
    scale: number;
    rotation: number;
    background: string | null;
    floor: string | null;
    environment: number;
  } & Record<Lamp, number> &
    Record<`${Lamp}Color`, string>
>;

export const defaultRenderSettings: ModelRenderSettings = Object.freeze({
  samples: 64,
  scale: 2,
  rotation: 0,
  background: null,
  floor: null,
  environment: 100,
  key: 100,
  fill: 100,
  rim: 100,
  keyColor: '#fff7ee',
  fillColor: '#e0ebff',
  rimColor: '#e2edff',
});

export function studioColors(settings: ModelRenderSettings, dark: boolean) {
  return {
    background: settings.background ?? (dark ? '#30353d' : '#f1f4f8'),
    floor: settings.floor ?? (dark ? '#454b53' : '#e4e9ef'),
  };
}

const isColor = (value: unknown) => typeof value === 'string' && /^#[\da-f]{6}$/i.test(value);
const isPower = (value: number) => Number.isInteger(value) && value >= 0 && value <= 200;

export function isModelRenderSettings(value: unknown): value is ModelRenderSettings {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const settings = value as ModelRenderSettings;
  return (
    Object.keys(settings).length === Object.keys(defaultRenderSettings).length &&
    Object.keys(defaultRenderSettings).every((key) => Object.hasOwn(settings, key)) &&
    renderSampleCounts.some((n) => n === settings.samples) &&
    renderScales.some((n) => n === settings.scale) &&
    lightRotations.some((n) => n === settings.rotation) &&
    (settings.background === null || isColor(settings.background)) &&
    (settings.floor === null || isColor(settings.floor)) &&
    isPower(settings.environment) &&
    studioLamps.every((lamp) => isPower(settings[lamp]) && isColor(settings[`${lamp}Color`]))
  );
}
