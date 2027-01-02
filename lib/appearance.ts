import { symbolRoleColors } from './schematic/symbol-role';
import { isPartsLists, type PartsLists } from './parts-list-preferences';
import { openpeGreen } from './openpe-palette';
import {
  defaultLeftButtonDrag,
  leftButtonDragOptions,
  type LeftButtonDrag,
} from './selection-drag';
import {
  defaultLayoutGridSpacing,
  layoutGridSpacingOptions,
  type LayoutGridSpacing,
} from './layout-grid';
import {
  defaultSchematicLayers,
  validateSchematicLayers,
  schematicTextColors,
  gridSpacingOptions,
  type GridSpacing,
  type SchematicLayers,
} from './schematic/layers';

export const textSizePresets = {
  small: 13,
  compact: 14,
  standard: 15,
  large: 17,
  'extra-large': 19,
} as const;

export const sourceWhitespaceOptions = [
  { value: 'guides', label: 'Lines' },
  { value: 'rainbow', label: 'Blocks' },
] as const;

export const fontOptions = [
  { value: 'system', label: 'System' },
  { value: 'technical', label: 'Bahnschrift' },
  { value: 'sans', label: 'Arial' },
  { value: 'serif', label: 'Georgia' },
] as const;
export const codeFontOptions = [
  { value: 'system', label: 'System' },
  { value: 'consolas', label: 'Consolas' },
  { value: 'courier', label: 'Courier New' },
] as const;
export const fontStyleOptions = [
  { value: 'regular', label: 'Regular' },
  { value: 'medium', label: 'Medium' },
  { value: 'bold', label: 'Bold' },
  { value: 'italic', label: 'Italic' },
] as const;
export const presetOptions = [
  { value: 'openpe', label: 'OpenPE' },
  { value: 'graphite', label: 'Graphite' },
  { value: 'paper', label: 'Paper' },
] as const;
export type VisualProfile = {
  preset: (typeof presetOptions)[number]['value'];
  accent: string | null;
  background: string | null;
  foreground: string | null;
  uiFont: (typeof fontOptions)[number]['value'];
  contentFont: 'inherit' | VisualProfile['uiFont'];
  codeFont: (typeof codeFontOptions)[number]['value'];
  uiStyle: (typeof fontStyleOptions)[number]['value'];
  contentStyle: VisualProfile['uiStyle'];
  codeStyle: VisualProfile['uiStyle'];
};
const defaultProfile: VisualProfile = {
  preset: 'openpe',
  accent: null,
  background: null,
  foreground: null,
  uiFont: 'system',
  contentFont: 'inherit',
  codeFont: 'system',
  uiStyle: 'regular',
  contentStyle: 'regular',
  codeStyle: 'regular',
};

export const defaultHomeColumns = 3;
export const homeColumnOptions = [1, 2, 3, 4, 5, 6] as const;

export type Appearance = {
  leftButtonDrag: LeftButtonDrag;
  schematicLayers: SchematicLayers;
  gridSpacing: GridSpacing;
  layoutGridSpacing: LayoutGridSpacing;
  modelGridSpacing: GridSpacing;
  theme: 'light' | 'dark' | 'system';
  textSize: keyof typeof textSizePresets;
  motion: 'system' | 'reduced' | 'full';
  sourceWhitespace: (typeof sourceWhitespaceOptions)[number]['value'];
  uiSize: number | null;
  contentSize: number | null;
  codeSize: number | null;
  separateModes: boolean;
  profiles: { shared: VisualProfile; light: VisualProfile; dark: VisualProfile };
  // Required by the v1 storage format. Preserve both fields without applying them to the UI.
  translucentSidebar: boolean;
  sidebarOpacity: number;
  contrast: number;
  smartPunctuation: boolean;
  fullWidth: boolean;
  homeColumns?: number;
  partsLists?: PartsLists;
  showSubsheetPreviews?: boolean;
  showLayoutScaleBar?: boolean;
};

export const appearanceKey = 'openpe.appearance.v1';
export const layoutPreferencesKey = 'openpe.layout-preferences.v1';
export const defaultLayoutPreferences = Object.freeze({ placementSuggestions: false });

export function validateLayoutPreferences(value: unknown): { placementSuggestions: boolean } {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    Object.keys(value).length !== 1 ||
    !Object.hasOwn(value, 'placementSuggestions') ||
    !('placementSuggestions' in value) ||
    typeof value.placementSuggestions !== 'boolean'
  )
    throw new Error('Invalid layout preferences');
  return { placementSuggestions: value.placementSuggestions };
}

export const defaultAppearance: Appearance = {
  leftButtonDrag: defaultLeftButtonDrag,
  schematicLayers: { ...defaultSchematicLayers },
  gridSpacing: defaultLayoutGridSpacing,
  layoutGridSpacing: defaultLayoutGridSpacing,
  modelGridSpacing: defaultLayoutGridSpacing,
  theme: 'light',
  textSize: 'standard',
  motion: 'system',
  sourceWhitespace: 'rainbow',
  uiSize: null,
  contentSize: null,
  codeSize: null,
  separateModes: false,
  profiles: {
    shared: { ...defaultProfile },
    light: { ...defaultProfile },
    dark: { ...defaultProfile },
  },
  translucentSidebar: false,
  sidebarOpacity: 85,
  contrast: 60,
  smartPunctuation: false,
  fullWidth: false,
};

export function parseAppearance(raw: string | null): Appearance {
  if (raw === null) return structuredClone(defaultAppearance);
  return validateAppearance(JSON.parse(raw));
}

export function validateAppearance(value: unknown): Appearance {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('Invalid appearance settings');
  const settings = value as Record<string, unknown>;
  if (
    Object.keys(defaultAppearance).some((key) => !Object.hasOwn(settings, key)) ||
    Object.keys(settings).some(
      (key) =>
        !['homeColumns', 'partsLists', 'showSubsheetPreviews', 'showLayoutScaleBar'].includes(key) &&
        !Object.hasOwn(defaultAppearance, key),
    ) ||
    (Object.hasOwn(settings, 'partsLists') && !isPartsLists(settings.partsLists)) ||
    (Object.hasOwn(settings, 'homeColumns') &&
      !homeColumnOptions.some((columns) => columns === settings.homeColumns)) ||
    (Object.hasOwn(settings, 'leftButtonDrag') &&
      !leftButtonDragOptions.some((option) => option.value === settings.leftButtonDrag)) ||
    (Object.hasOwn(settings, 'gridSpacing') &&
      !gridSpacingOptions.some((spacing) => spacing === settings.gridSpacing)) ||
    (Object.hasOwn(settings, 'layoutGridSpacing') &&
      !layoutGridSpacingOptions.some((spacing) => spacing === settings.layoutGridSpacing)) ||
    (Object.hasOwn(settings, 'modelGridSpacing') &&
      !gridSpacingOptions.some((spacing) => spacing === settings.modelGridSpacing)) ||
    (Object.hasOwn(settings, 'sourceWhitespace') &&
      !sourceWhitespaceOptions.some((option) => option.value === settings.sourceWhitespace)) ||
    typeof settings.theme !== 'string' ||
    !['light', 'dark', 'system'].includes(settings.theme) ||
    typeof settings.textSize !== 'string' ||
    !Object.hasOwn(textSizePresets, settings.textSize) ||
    typeof settings.motion !== 'string' ||
    !['system', 'reduced', 'full'].includes(settings.motion)
  )
    throw new Error('Invalid appearance settings');
  for (const key of ['uiSize', 'contentSize', 'codeSize']) {
    const size = settings[key];
    if (
      Object.hasOwn(settings, key) &&
      size !== null &&
      (typeof size !== 'number' ||
        !Number.isInteger(size) ||
        size < 12 ||
        size > (key === 'uiSize' ? 20 : 28))
    )
      throw new Error('Font size is outside the supported range');
  }
  for (const key of [
    'separateModes',
    'translucentSidebar',
    'smartPunctuation',
    'fullWidth',
    'showSubsheetPreviews',
    'showLayoutScaleBar',
  ])
    if (Object.hasOwn(settings, key) && typeof settings[key] !== 'boolean')
      throw new Error('Invalid appearance toggle');
  for (const key of ['sidebarOpacity', 'contrast'])
    if (
      Object.hasOwn(settings, key) &&
      (typeof settings[key] !== 'number' ||
        !Number.isInteger(settings[key]) ||
        settings[key] < (key === 'sidebarOpacity' ? 40 : 0) ||
        settings[key] > 100)
    )
      throw new Error('Invalid appearance range');
  const profiles = settings.profiles;
  if (
    !profiles ||
    typeof profiles !== 'object' ||
    Array.isArray(profiles) ||
    Object.keys(profiles).length !== 3 ||
    !['shared', 'light', 'dark'].every((key) => Object.hasOwn(profiles, key))
  )
    throw new Error('Invalid appearance profiles');
  const profileMap = profiles as Record<string, unknown>;
  return {
    ...settings,
    schematicLayers: validateSchematicLayers(settings.schematicLayers),
    theme: settings.theme as Appearance['theme'],
    textSize: settings.textSize as Appearance['textSize'],
    motion: settings.motion as Appearance['motion'],
    sourceWhitespace: settings.sourceWhitespace as Appearance['sourceWhitespace'],
    profiles: {
      shared: validateProfile(profileMap.shared),
      light: validateProfile(profileMap.light),
      dark: validateProfile(profileMap.dark),
    },
  } as Appearance;
}

function validateProfile(value: unknown): VisualProfile {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('Invalid theme profile');
  const p = value as Record<string, unknown>;
  if (
    Object.keys(p).length !== Object.keys(defaultProfile).length ||
    Object.keys(p).some((key) => !Object.hasOwn(defaultProfile, key))
  )
    throw new Error('Invalid theme fields');
  for (const key of ['accent', 'background', 'foreground'])
    if (p[key] !== null && (typeof p[key] !== 'string' || !/^#[\da-f]{6}$/i.test(p[key])))
      throw new Error('Colors must be six-digit hex values');
  const oneOf = (key: string, values: readonly string[]) => {
    if (typeof p[key] !== 'string' || !values.includes(p[key]))
      throw new Error('Invalid theme choice');
  };
  oneOf(
    'preset',
    presetOptions.map((o) => o.value),
  );
  oneOf(
    'uiFont',
    fontOptions.map((o) => o.value),
  );
  oneOf('contentFont', ['inherit', ...fontOptions.map((o) => o.value)]);
  oneOf(
    'codeFont',
    codeFontOptions.map((o) => o.value),
  );
  for (const key of ['uiStyle', 'contentStyle', 'codeStyle'])
    oneOf(
      key,
      fontStyleOptions.map((o) => o.value),
    );
  return { ...p } as VisualProfile;
}

export function activeProfile(settings: Appearance, mode: 'light' | 'dark') {
  return settings.profiles[settings.separateModes ? mode : 'shared'];
}
export function appearanceSizes(settings: Appearance) {
  const base = textSizePresets[settings.textSize];
  return {
    ui: settings.uiSize ?? base,
    content: settings.contentSize ?? base,
    code: settings.codeSize ?? base - 1,
  };
}
export function profileColors(profile: VisualProfile, mode: 'light' | 'dark') {
  const dark = mode === 'dark';
  const palettes = {
    openpe: dark
      ? ['#202020', '#f0f0f0', openpeGreen.outline]
      : ['#ffffff', '#202020', openpeGreen.outline],
    graphite: dark ? ['#191c21', '#e4e8ef', '#8aadeb'] : ['#f4f6fa', '#273244', '#3865a0'],
    paper: dark ? ['#2d261e', '#eee2ca', '#b1c58a'] : ['#f7f1e3', '#3d3328', '#526a3b'],
  };
  const [background, foreground, accent] = palettes[profile.preset];
  return {
    background: profile.background ?? background,
    foreground: profile.foreground ?? foreground,
    accent: profile.accent ?? accent,
  };
}

function mix(a: string, b: string, amount: number) {
  return (
    '#' +
    [1, 3, 5]
      .map((i) =>
        Math.round(
          parseInt(a.slice(i, i + 2), 16) * (1 - amount) + parseInt(b.slice(i, i + 2), 16) * amount,
        )
          .toString(16)
          .padStart(2, '0'),
      )
      .join('')
  );
}
const fontFamilies = {
  system: "'Segoe UI', 'Helvetica Neue', Arial, 'Microsoft YaHei', sans-serif",
  technical: "Bahnschrift, 'DIN Alternate', 'Arial Narrow', 'Microsoft YaHei', sans-serif",
  sans: "Arial, 'Microsoft YaHei', sans-serif",
  serif: "Georgia, 'Times New Roman', 'SimSun', serif",
};
const codeFamilies = {
  system: "'Cascadia Code', Consolas, monospace",
  consolas: 'Consolas, monospace',
  courier: "'Courier New', monospace",
};
export function appearanceVariables(
  settings: Appearance,
  mode: 'light' | 'dark',
): Record<string, string> {
  const profile = activeProfile(settings, mode);
  const size = appearanceSizes(settings);
  const { background: bg, foreground: fg, accent } = profileColors(profile, mode);
  const luminance = [1, 3, 5].reduce(
    (sum, offset, index) =>
      sum +
      (parseInt(bg.slice(offset, offset + 2), 16) / 255) * [0.2126, 0.7152, 0.0722][index],
    0,
  );
  const lightSurface = luminance >= 0.5;
  const vars: Record<string, string> = {
    ...schematicTextColors[lightSurface ? 'light' : 'dark'],
    ...symbolRoleColors[lightSurface ? 'light' : 'dark'],
    '--profile-accent': accent,
    '--agent-logo-filter': lightSurface ? 'none' : 'invert(1)',
    '--font-step': `${size.ui - 15}px`,
    '--content-size': `${size.content}px`,
    '--code-size': `${size.code}px`,
    '--ui-font': fontFamilies[profile.uiFont],
    '--content-font':
      fontFamilies[profile.contentFont === 'inherit' ? profile.uiFont : profile.contentFont],
    '--code-font': codeFamilies[profile.codeFont],
  };
  for (const [target, style] of [
    ['ui', profile.uiStyle],
    ['content', profile.contentStyle],
    ['code', profile.codeStyle],
  ]) {
    vars[`--${target}-weight`] = style === 'bold' ? '700' : style === 'medium' ? '500' : '400';
    vars[`--${target}-style`] = style === 'italic' ? 'italic' : 'normal';
  }
  if (
    profile.preset !== 'openpe' ||
    profile.background ||
    profile.foreground ||
    settings.contrast !== 60
  ) {
    const c = settings.contrast / 100;
    Object.assign(vars, {
      '--surface': bg,
      '--canvas': bg,
      '--shell': mix(bg, fg, 0.035),
      '--panel': mix(bg, fg, 0.025),
      '--text-strong': fg,
      '--text': mix(bg, fg, 0.72 + c * 0.28),
      '--muted': mix(bg, fg, 0.48 + c * 0.32),
      '--soft': mix(bg, fg, 0.38 + c * 0.32),
      '--faint': mix(bg, fg, 0.22 + c * 0.25),
      '--line': mix(bg, fg, 0.08 + c * 0.2),
      '--line-soft': mix(bg, fg, 0.04 + c * 0.12),
      '--border-strong': mix(bg, fg, 0.18 + c * 0.24),
      '--tint': mix(bg, fg, 0.08),
      '--accent': mix(bg, fg, 0.85),
      '--accent-strong': fg,
      '--on-accent': bg,
    });
  }
  return vars;
}

/** Only transform the just-typed suffix in prose; pasted text, code and numeric units stay literal. */
export function smartPunctuationEdit(value: string, caret: number) {
  const before = value.slice(0, caret);
  if (
    (before.match(/```/g)?.length ?? 0) % 2 ||
    (before.split('\n').at(-1)?.match(/`/g)?.length ?? 0) % 2
  )
    return { value, caret };
  let replacement = before;
  if (before.endsWith('...')) replacement = before.slice(0, -3) + '…';
  else if (before.endsWith('--')) replacement = before.slice(0, -2) + '—';
  else if (before.endsWith('->')) replacement = before.slice(0, -2) + '→';
  else if (before.endsWith('<-')) replacement = before.slice(0, -2) + '←';
  else if (/["']$/.test(before) && !/\d["']$/.test(before)) {
    const opening = before.length === 1 || /[\s([{]["']$/.test(before);
    const quote = before.endsWith('"') ? (opening ? '“' : '”') : opening ? '‘' : '’';
    replacement = before.slice(0, -1) + quote;
  }
  return { value: replacement + value.slice(caret), caret: replacement.length };
}
