import {
  defaultAppearance as defaults,
  type Appearance,
  type VisualProfile,
} from '@/lib/appearance';

function withPalette(fonts: VisualProfile, colors: VisualProfile): VisualProfile {
  const { preset, accent, background, foreground } = colors;
  return { ...fonts, preset, accent, background, foreground };
}

export function resetPreferences(
  current: Appearance,
  page: 'theme' | 'fonts' | 'home' | 'schematic' | 'layout',
): Appearance {
  switch (page) {
    case 'theme':
    case 'fonts': {
      const profiles = { ...current.profiles };
      for (const key of ['shared', 'light', 'dark'] as const) {
        const original = defaults.profiles[key];
        profiles[key] =
          page === 'theme'
            ? withPalette(profiles[key], original)
            : withPalette(original, profiles[key]);
      }
      if (page === 'fonts') {
        const { textSize, uiSize, contentSize, codeSize, sourceWhitespace } = defaults;
        return { ...current, profiles, textSize, uiSize, contentSize, codeSize, sourceWhitespace };
      }
      const { theme, motion, separateModes, translucentSidebar, sidebarOpacity, contrast } =
        defaults;
      return {
        ...current,
        profiles,
        theme,
        motion,
        separateModes,
        translucentSidebar,
        sidebarOpacity,
        contrast,
      };
    }
    case 'home': {
      const { homeColumns: _homeColumns, ...rest } = current;
      return { ...rest, fullWidth: defaults.fullWidth };
    }
    case 'schematic': {
      const { showSubsheetPreviews: _previews, ...rest } = current;
      return { ...rest, leftButtonDrag: defaults.leftButtonDrag };
    }
    case 'layout': {
      const { showLayoutScaleBar: _scale, ...rest } = current;
      return rest;
    }
  }
}
