'use client';
import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type CSSProperties,
  type Ref,
  type RefObject,
} from 'react';
import {
  appearanceKey,
  defaultAppearance,
  defaultLayoutPreferences,
  layoutPreferencesKey,
  parseAppearance,
  validateLayoutPreferences,
  sourceWhitespaceOptions,
  activeProfile,
  appearanceSizes,
  appearanceVariables,
  profileColors,
  fontOptions,
  codeFontOptions,
  fontStyleOptions,
  presetOptions,
  type VisualProfile,
  type Appearance,
} from '@/lib/appearance';
import Select from './Select';
import { api } from '@/lib/bridge';
import { Check, ChevronDown } from 'lucide-react';

function ModePreview({ mode, appearance }: { mode: Appearance['theme']; appearance: Appearance }) {
  const palettes = mode === 'system' ? (['light', 'dark'] as const) : [mode];
  return (
    <span className="appearance-preview" aria-hidden="true">
      {palettes.map((palette) => {
        const { background, foreground, accent } = profileColors(
          activeProfile(appearance, palette),
          palette,
        );
        return (
          <span
            className={`appearance-preview-surface ${palette}`}
            key={palette}
            style={{
              '--preview-surface': background,
              '--preview-ink': foreground,
              '--preview-wire': accent,
            } as CSSProperties}
          >
            <span className="appearance-preview-rail">
              <i />
              <i />
              <i />
            </span>
            <span className="appearance-preview-chat">
              <i />
              <i />
              <i />
              <b />
            </span>
            <span className="appearance-preview-canvas">
              <i />
              <b />
            </span>
          </span>
        );
      })}
    </span>
  );
}

function useLayoutPreferences() {
  const [enabled, setEnabled] = useState<boolean>(defaultLayoutPreferences.placementSuggestions);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const raw = window.openpe
          ? await (await api('layout-preferences')).text()
          : localStorage.getItem(layoutPreferencesKey);
        if (!cancelled && raw !== null)
          setEnabled(validateLayoutPreferences(JSON.parse(raw)).placementSuggestions);
      } catch {
        if (!cancelled) setError('Could not load layout preferences.');
      } finally {
        if (!cancelled) setBusy(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);
  const update = useCallback(async (placementSuggestions: boolean) => {
    setBusy(true);
    try {
      const body = JSON.stringify({ placementSuggestions });
      if (window.openpe) await api('layout-preferences', { method: 'POST', body });
      else localStorage.setItem(layoutPreferencesKey, body);
      setEnabled(placementSuggestions);
      setError('');
    } catch {
      setError('Could not save layout preferences. Try again.');
    } finally {
      setBusy(false);
    }
  }, []);
  return useMemo(() => ({ enabled, busy, error, update }), [enabled, busy, error, update]);
}

export function useAppearance() {
  const layoutPreferences = useLayoutPreferences();
  const [appearance, setAppearance] = useState<Appearance>(defaultAppearance);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');
  const saves = useRef(Promise.resolve());
  const revision = useRef(0);
  const appliedVariables = useRef<string[]>([]);
  const [resolvedTheme, setResolvedTheme] = useState<'light' | 'dark'>('light');
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const raw = window.openpe
          ? await (await api('appearance')).text()
          : localStorage.getItem(appearanceKey);
        if (!cancelled) setAppearance(parseAppearance(raw));
      } catch {
        if (!cancelled)
          setError('Could not load appearance settings. Choose your preferences again.');
      } finally {
        if (!cancelled) setReady(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);
  useEffect(() => {
    if (!ready) return;
    const system = window.matchMedia('(prefers-color-scheme: dark)');
    const apply = () => {
      const root = document.documentElement;
      const mode =
        appearance.theme === 'system' ? (system.matches ? 'dark' : 'light') : appearance.theme;
      root.dataset.theme = mode;
      setResolvedTheme(mode);
      root.dataset.textSize = appearance.textSize;
      root.dataset.motion = appearance.motion;
      root.dataset.sourceWhitespace = appearance.sourceWhitespace;
      root.dataset.translucentSidebar = String(appearance.translucentSidebar);
      root.dataset.fullWidth = String(appearance.fullWidth);
      root.dataset.smartPunctuation = String(appearance.smartPunctuation);
      root.dataset.uiStyle = activeProfile(appearance, mode).uiStyle;
      for (const key of appliedVariables.current) root.style.removeProperty(key);
      const variables = appearanceVariables(appearance, mode);
      for (const [key, value] of Object.entries(variables)) root.style.setProperty(key, value);
      appliedVariables.current = Object.keys(variables);
    };
    apply();
    system.addEventListener('change', apply);
    return () => system.removeEventListener('change', apply);
  }, [appearance, ready]);
  const update = useCallback((next: Appearance) => {
    setAppearance(next);
    const currentRevision = ++revision.current;
    saves.current = saves.current.then(async () => {
      try {
        if (window.openpe) await api('appearance', { method: 'POST', body: JSON.stringify(next) });
        else localStorage.setItem(appearanceKey, JSON.stringify(next));
        if (currentRevision === revision.current) setError('');
      } catch {
        if (currentRevision === revision.current)
          setError('Appearance changed for this session, but could not be saved. Try again.');
      }
    });
  }, []);
  return useMemo(
    () => ({ appearance, update, error, ready, resolvedTheme, layoutPreferences }),
    [appearance, update, error, ready, resolvedTheme, layoutPreferences],
  );
}

function NumberSetting({
  label,
  value,
  max,
  disabled,
  onChange,
}: {
  label: string;
  value: number;
  max: number;
  disabled: boolean;
  onChange: (value: number) => void;
}) {
  const [draft, setDraft] = useState(String(value));
  const [invalid, setInvalid] = useState(false);
  const composing = useRef(false);
  const edited = useRef(false);
  useEffect(() => {
    edited.current = false;
    setDraft(String(value));
    setInvalid(false);
  }, [value]);
  function commit() {
    if (!edited.current || composing.current || disabled) return;
    const n = Number(draft);
    if (!draft.trim() || !Number.isInteger(n) || n < 12 || n > max) {
      setInvalid(true);
      return;
    }
    edited.current = false;
    setInvalid(false);
    onChange(n);
  }
  return (
    <div className="appearance-row">
      <span>{label} (px)</span>
      <div className="appearance-number">
        <input
          type="number"
          aria-label={label}
          aria-description="Pixels"
          min={12}
          max={max}
          step={1}
          value={draft}
          disabled={disabled}
          aria-invalid={invalid}
          onChange={(e) => {
            edited.current = true;
            setDraft(e.target.value);
          }}
          onCompositionStart={() => {
            composing.current = true;
          }}
          onCompositionEnd={() => {
            composing.current = false;
          }}
          onBlur={commit}
          onKeyDown={(e) => {
            if (composing.current || e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229)
              return;
            if (e.key === 'Enter') {
              e.preventDefault();
              commit();
            }
            if (e.key === 'Escape') {
              e.preventDefault();
              e.stopPropagation();
              edited.current = false;
              setDraft(String(value));
              setInvalid(false);
            }
          }}
        />
        {invalid && <small role="alert">Use 12–{max} whole pixels.</small>}
      </div>
    </div>
  );
}

const paletteFields = [
  ['accent', 'Accent color'],
  ['background', 'Background'],
  ['foreground', 'Foreground'],
] as const;
type PaletteColor = (typeof paletteFields)[number][0];
type ProfileTarget = keyof Appearance['profiles'];
type ColorDraft = { value?: string | null; text?: string };
type PaletteDraft = Partial<Record<PaletteColor, ColorDraft>> & {
  preset?: VisualProfile['preset'];
};
export type AppearanceSettingsHandle = { applyPalette: () => boolean };

const hexColor = /^#[\da-f]{6}$/i;

function profileWithPalette(profile: VisualProfile, draft: PaletteDraft): VisualProfile {
  const next = { ...profile, preset: draft.preset ?? profile.preset };
  for (const [color] of paletteFields) {
    const value = draft[color]?.value;
    if (value !== undefined) next[color] = value;
  }
  return next;
}

function ColorSetting({
  label,
  value,
  draft,
  disabled,
  composing,
  onChange,
}: {
  label: string;
  value: string;
  draft: ColorDraft | undefined;
  disabled: boolean;
  composing: RefObject<boolean>;
  onChange: (draft: ColorDraft) => void;
}) {
  const [showError, setShowError] = useState(false);
  const text = draft?.text;
  const invalid = showError && text !== undefined && !hexColor.test(text);
  function accept(next: string) {
    if (disabled || composing.current) return;
    setShowError(false);
    onChange({ value: next === value ? draft?.value : next });
  }
  function commit() {
    if (disabled || composing.current || text === undefined) return;
    if (hexColor.test(text)) accept(text.toLowerCase());
    else setShowError(true);
  }
  return (
    <div className="appearance-row">
      <span>{label}</span>
      <div className="appearance-color">
        <input
          className="color-field-swatch"
          type="color"
          aria-label={`${label} picker`}
          value={value}
          disabled={disabled}
          onChange={(e) => accept(e.target.value)}
        />
        <input
          className="color-field-value"
          type="text"
          aria-label={label}
          spellCheck={false}
          maxLength={7}
          value={text ?? value}
          disabled={disabled}
          aria-invalid={invalid}
          onChange={(e) => {
            setShowError(false);
            onChange({ ...draft, text: e.target.value });
          }}
          onBlur={commit}
          onKeyDown={(e) => {
            if (composing.current || e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229)
              return;
            if (e.key === 'Enter') {
              e.preventDefault();
              commit();
            }
            if (e.key === 'Escape') {
              e.preventDefault();
              e.stopPropagation();
              accept(value);
            }
          }}
        />
        {invalid && <small role="alert">Use a color such as #202020.</small>}
      </div>
    </div>
  );
}

function AppearanceSelect(props: ComponentProps<typeof Select>) {
  const label = props.options.find((option) => option.value === props.value)?.label;
  return (
    <Select
      {...props}
      displayValue={
        label && (
          <span className="select-value" title={label}>
            {label}
          </span>
        )
      }
    />
  );
}

export function ToggleSetting({
  label,
  checked,
  disabled,
  onChange,
  className = 'appearance-row',
}: {
  label: string;
  checked: boolean;
  disabled: boolean;
  onChange: (value: boolean) => void;
  className?: string;
}) {
  return (
    <div className={className}>
      <span>{label}</span>
      <button
        type="button"
        role="switch"
        className="appearance-toggle"
        aria-label={label}
        aria-checked={checked}
        disabled={disabled}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) {
            event.preventDefault();
            event.stopPropagation();
          }
        }}
        onClick={() => onChange(!checked)}
      >
        <span />
      </button>
    </div>
  );
}

export default function AppearanceSettings({
  ref,
  settings,
}: {
  ref: Ref<AppearanceSettingsHandle>;
  settings: ReturnType<typeof useAppearance>;
}) {
  const { appearance, update, error, ready, resolvedTheme } = settings;
  const [paletteDrafts, setPaletteDrafts] = useState<Partial<Record<ProfileTarget, PaletteDraft>>>(
    {},
  );
  const [paletteError, setPaletteError] = useState('');
  const composingColor = useRef(false);
  const target = appearance.separateModes ? resolvedTheme : 'shared';
  const profile = appearance.profiles[target];
  const paletteDraft = paletteDrafts[target] ?? {};
  const paletteProfile = profileWithPalette(profile, paletteDraft);
  const colors = profileColors(paletteProfile, resolvedTheme);
  const sizes = appearanceSizes(appearance);
  useImperativeHandle(ref, () => ({
    applyPalette() {
      if (composingColor.current) return false;
      const profiles = { ...appearance.profiles };
      let changed = false;
      for (const key of ['shared', 'light', 'dark'] as const) {
        const draft = paletteDrafts[key];
        if (!draft) continue;
        const saved = profiles[key];
        const next = profileWithPalette(saved, draft);
        const resolved = profileColors(next, key === 'shared' ? resolvedTheme : key);
        for (const [color, label] of paletteFields) {
          const text = draft[color]?.text;
          if (text === undefined) continue;
          if (!hexColor.test(text)) {
            const scope = key === 'shared' ? '' : ` in the ${key} profile`;
            setPaletteError(`${label}${scope} must be a six-digit hex color.`);
            return false;
          }
          const value = text.toLowerCase();
          if (value !== resolved[color]) next[color] = value;
        }
        changed ||=
          next.preset !== saved.preset ||
          paletteFields.some(([color]) => next[color] !== saved[color]);
        profiles[key] = next;
      }
      if (changed) update({ ...appearance, profiles });
      return true;
    },
  }));
  function editPalette(changes: PaletteDraft) {
    setPaletteError('');
    setPaletteDrafts((current) => ({
      ...current,
      [target]: { ...current[target], ...changes },
    }));
  }
  function changeProfile(changes: Partial<VisualProfile>) {
    update({
      ...appearance,
      profiles: { ...appearance.profiles, [target]: { ...profile, ...changes } },
    });
  }
  function profileSelect(
    label: string,
    key: 'uiFont' | 'contentFont' | 'codeFont' | 'uiStyle' | 'contentStyle' | 'codeStyle',
    options: readonly { value: string; label: string }[],
  ) {
    const fontFamily = key === 'uiFont' || key === 'contentFont' || key === 'codeFont';
    return (
      <div className="appearance-row">
        <span>{label}</span>
        <AppearanceSelect
          label={label}
          disabled={!ready}
          value={profile[key]}
          options={[...options]}
          popupClassName={fontFamily ? 'appearance-font-menu' : undefined}
          onChange={(value) => changeProfile({ [key]: value })}
        />
      </div>
    );
  }
  return (
    <section className="appearance-settings" aria-labelledby="appearance-heading">
      <h3 id="appearance-heading">Appearance</h3>
      <div className="appearance-card appearance-mode-row">
        <span>Mode</span>
        <div className="appearance-modes" role="radiogroup" aria-label="Mode">
          {(['system', 'light', 'dark'] as const).map((theme) => (
            <label className="appearance-mode" key={theme}>
              <input
                type="radio"
                name="appearance-theme"
                value={theme}
                checked={appearance.theme === theme}
                disabled={!ready}
                onChange={() => update({ ...appearance, theme })}
              />
              <span className="appearance-mode-art">
                <ModePreview mode={theme} appearance={appearance} />
                {appearance.theme === theme && (
                  <Check className="appearance-mode-check" size={13} aria-hidden="true" />
                )}
              </span>
              <span>{theme === 'system' ? 'System' : theme === 'light' ? 'Light' : 'Dark'}</span>
            </label>
          ))}
        </div>
      </div>
      <div
        className="appearance-card appearance-group"
        onCompositionStart={() => {
          composingColor.current = true;
        }}
        onCompositionEnd={() => {
          composingColor.current = false;
        }}
      >
        <div className="appearance-row">
          <span>Theme</span>
          <AppearanceSelect
            label="Theme"
            disabled={!ready}
            value={paletteProfile.preset}
            options={[...presetOptions]}
            onChange={(preset) =>
              editPalette({
                preset: preset as VisualProfile['preset'],
                accent: { value: null },
                background: { value: null },
                foreground: { value: null },
              })
            }
          />
        </div>
        {paletteFields.map(([color, label]) => (
          <ColorSetting
            key={`${target}-${color}`}
            label={label}
            value={colors[color]}
            draft={paletteDraft[color]}
            disabled={!ready}
            composing={composingColor}
            onChange={(draft) => editPalette({ [color]: draft })}
          />
        ))}
        {profileSelect('Interface font', 'uiFont', fontOptions)}
      </div>
      {paletteError && (
        <p className="dialog-error" role="alert">
          {paletteError}
        </p>
      )}
      <div className="appearance-card appearance-group">
        <NumberSetting
          label="Text size"
          value={sizes.ui}
          max={20}
          disabled={!ready}
          onChange={(size) =>
            update({
              ...appearance,
              uiSize: size,
              contentSize: size,
              codeSize: Math.max(12, size - 1),
            })
          }
        />
      </div>
      <details className="appearance-advanced">
        <summary>
          Advanced <ChevronDown size={14} aria-hidden="true" />
        </summary>
        <div className="appearance-card appearance-group">
          <NumberSetting
            label="Interface text size"
            value={sizes.ui}
            max={20}
            disabled={!ready}
            onChange={(uiSize) => update({ ...appearance, uiSize })}
          />
          <NumberSetting
            label="Content text size"
            value={sizes.content}
            max={28}
            disabled={!ready}
            onChange={(contentSize) => update({ ...appearance, contentSize })}
          />
          <NumberSetting
            label="Code text size"
            value={sizes.code}
            max={28}
            disabled={!ready}
            onChange={(codeSize) => update({ ...appearance, codeSize })}
          />
        </div>
        <div className="appearance-card appearance-group">
          {profileSelect('Interface font style', 'uiStyle', fontStyleOptions)}
          {profileSelect('Content font', 'contentFont', [
            { value: 'inherit', label: 'Inherit' },
            ...fontOptions,
          ])}
          {profileSelect('Content font style', 'contentStyle', fontStyleOptions)}
          {profileSelect('Code font', 'codeFont', codeFontOptions)}
          {profileSelect('Code font style', 'codeStyle', fontStyleOptions)}
          <ToggleSetting
            label="Translucent sidebar"
            checked={appearance.translucentSidebar}
            disabled={!ready}
            onChange={(translucentSidebar) => update({ ...appearance, translucentSidebar })}
          />
          {appearance.translucentSidebar && (
            <div className="appearance-row">
              <span>Sidebar opacity</span>
              <div className="appearance-range">
                <input
                  aria-label="Sidebar opacity"
                  type="range"
                  min="40"
                  max="100"
                  value={appearance.sidebarOpacity}
                  disabled={!ready}
                  onChange={(e) =>
                    update({ ...appearance, sidebarOpacity: Number(e.target.value) })
                  }
                />
                <output>{appearance.sidebarOpacity}%</output>
              </div>
            </div>
          )}
          <div className="appearance-row">
            <span>Contrast</span>
            <div className="appearance-range">
              <input
                aria-label="Contrast"
                type="range"
                min="0"
                max="100"
                value={appearance.contrast}
                disabled={!ready}
                onChange={(e) => update({ ...appearance, contrast: Number(e.target.value) })}
              />
              <output>{appearance.contrast}</output>
            </div>
          </div>
        </div>
        <div className="appearance-card appearance-group">
          <ToggleSetting
            label="Smart punctuation"
            checked={appearance.smartPunctuation}
            disabled={!ready}
            onChange={(smartPunctuation) => update({ ...appearance, smartPunctuation })}
          />
          <ToggleSetting
            label="Full-width content"
            checked={appearance.fullWidth}
            disabled={!ready}
            onChange={(fullWidth) => update({ ...appearance, fullWidth })}
          />
          <div className="appearance-row">
            <span>Source indentation</span>
            <AppearanceSelect
              label="Source indentation"
              popupMatchWidth="content"
              disabled={!ready}
              value={appearance.sourceWhitespace}
              onChange={(sourceWhitespace) =>
                update({
                  ...appearance,
                  sourceWhitespace: sourceWhitespace as Appearance['sourceWhitespace'],
                })
              }
              options={[...sourceWhitespaceOptions]}
            />
          </div>
        </div>
      </details>
      {error && (
        <p className="dialog-error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
