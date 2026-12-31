'use client';
import {
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type ComponentProps,
  type CSSProperties,
  type ReactNode,
  type Ref,
} from 'react';
import {
  defaultHomeColumns,
  homeColumnOptions,
  sourceWhitespaceOptions,
  activeProfile,
  appearanceSizes,
  profileColors,
  fontOptions,
  codeFontOptions,
  fontStyleOptions,
  presetOptions,
  type VisualProfile,
  type Appearance,
} from '@/lib/appearance';
import { openpeGreen } from '@/lib/openpe-palette';
import ColorField, { parseHexColor } from './ColorField';
import Select from './Select';
import ToggleSetting from './ToggleSetting';
import type { useAppearance } from './useAppearance';
import { Check } from 'lucide-react';
import { leftButtonDragOptions } from '@/lib/selection-drag';
import { guardButtonActivation } from './button-activation';

function PreviewChoice({
  name,
  value,
  label,
  checked,
  disabled,
  onChange,
  children,
}: {
  name: string;
  value: string | number;
  label: string;
  checked: boolean;
  disabled: boolean;
  onChange: () => void;
  children: ReactNode;
}) {
  return (
    <label className="appearance-mode">
      <input
        type="radio"
        name={name}
        value={value}
        checked={checked}
        disabled={disabled}
        onKeyDown={guardButtonActivation}
        onChange={onChange}
      />
      <span className="appearance-mode-art" aria-hidden="true">
        {children}
        {checked && <Check className="appearance-mode-check" size={13} aria-hidden="true" />}
      </span>
      <span>{label}</span>
    </label>
  );
}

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
            style={
              {
                '--preview-surface': background,
                '--preview-ink': foreground,
                '--preview-wire': accent,
              } as CSSProperties
            }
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

function NumberSetting({
  label,
  description,
  value,
  max,
  disabled,
  onChange,
}: {
  label: string;
  description?: string;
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
          aria-description={description ? 'Pixels. ' + description : 'Pixels'}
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
export type AppearanceSettingsHandle = { preparePalette: () => (() => void) | null };

function profileWithPalette(profile: VisualProfile, draft: PaletteDraft): VisualProfile {
  const next = { ...profile, preset: draft.preset ?? profile.preset };
  for (const [color] of paletteFields) {
    const value = draft[color]?.value;
    if (value !== undefined) next[color] = value;
  }
  return next;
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
  useImperativeHandle(ref, () => ({
    preparePalette() {
      if (composingColor.current) return null;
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
          const value = parseHexColor(text);
          if (!value) {
            const scope = key === 'shared' ? '' : ` in the ${key} profile`;
            setPaletteError(`${label}${scope} must be a six-digit hex color.`);
            return null;
          }
          if (value !== resolved[color]) next[color] = value;
        }
        changed ||=
          next.preset !== saved.preset ||
          paletteFields.some(([color]) => next[color] !== saved[color]);
        profiles[key] = next;
      }
      return () => {
        if (changed) update({ ...appearance, profiles });
        setPaletteDrafts({});
        setPaletteError('');
      };
    },
  }));
  function editPalette(changes: PaletteDraft) {
    setPaletteError('');
    setPaletteDrafts((current) => ({
      ...current,
      [target]: { ...current[target], ...changes },
    }));
  }

  return (
    <div className="settings-groups">
      <div className="settings-card appearance-mode-row">
        <span>Mode</span>
        <div className="appearance-modes" role="radiogroup" aria-label="Mode">
          {(['system', 'light', 'dark'] as const).map((theme) => (
            <PreviewChoice
              key={theme}
              name="appearance-theme"
              value={theme}
              label={theme === 'system' ? 'System' : theme === 'light' ? 'Light' : 'Dark'}
              checked={appearance.theme === theme}
              disabled={!ready}
              onChange={() => update({ ...appearance, theme })}
            >
              <ModePreview mode={theme} appearance={appearance} />
            </PreviewChoice>
          ))}
        </div>
      </div>
      <section>
        <h4 className="settings-group-heading">Color palette</h4>
        <div
          className="settings-card"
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
          {paletteFields.map(([color, label]) => {
            const draft = paletteDraft[color];
            const override = draft?.value === undefined ? profile[color] : draft.value;
            const change = (next: ColorDraft) => editPalette({ [color]: next });
            return (
              <div className="appearance-row" key={`${target}-${color}`}>
                <span>{label}</span>
                <ColorField
                  label={`${label} picker`}
                  hexLabel={label}
                  value={colors[color]}
                  green={openpeGreen.outline}
                  text={draft?.text}
                  disabled={!ready}
                  composing={composingColor}
                  resetDisabled={override === null}
                  onReset={() => change({ value: null })}
                  onEdit={(text) => change({ ...draft, text })}
                  onChange={(next) =>
                    change({ value: next === colors[color] ? draft?.value : next })
                  }
                  onCancel={() => change({ value: draft?.value })}
                />
              </div>
            );
          })}
        </div>
        {paletteError && (
          <p className="dialog-error" role="alert">
            {paletteError}
          </p>
        )}
      </section>
      <section>
        <h4 className="settings-group-heading">Interface</h4>
        <div className="settings-card">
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
      </section>
      {error && (
        <p className="dialog-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

export function FontSettings({ settings }: { settings: ReturnType<typeof useAppearance> }) {
  const { appearance, update, ready, error, resolvedTheme } = settings;
  const target = appearance.separateModes ? resolvedTheme : 'shared';
  const profile = appearance.profiles[target];
  const sizes = appearanceSizes(appearance);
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
    <div className="settings-groups">
      <section>
        <h4 className="settings-group-heading">All text</h4>
        <div className="settings-card">
          <NumberSetting
            label="Base text size"
            description="Sets interface and content sizes together. Code is 1 px smaller, down to 12 px."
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
      </section>
      <section>
        <h4 className="settings-group-heading">Interface</h4>
        <div className="settings-card">
          {profileSelect('Interface font', 'uiFont', fontOptions)}
          {profileSelect('Interface font style', 'uiStyle', fontStyleOptions)}
          <NumberSetting
            label="Interface text size"
            value={sizes.ui}
            max={20}
            disabled={!ready}
            onChange={(uiSize) => update({ ...appearance, uiSize })}
          />
        </div>
      </section>
      <section>
        <h4 className="settings-group-heading">Content</h4>
        <div className="settings-card">
          {profileSelect('Content font', 'contentFont', [
            { value: 'inherit', label: 'Inherit' },
            ...fontOptions,
          ])}
          {profileSelect('Content font style', 'contentStyle', fontStyleOptions)}
          <NumberSetting
            label="Content text size"
            value={sizes.content}
            max={28}
            disabled={!ready}
            onChange={(contentSize) => update({ ...appearance, contentSize })}
          />
        </div>
      </section>
      <section>
        <h4 className="settings-group-heading">Code</h4>
        <div className="settings-card">
          {profileSelect('Code font', 'codeFont', codeFontOptions)}
          {profileSelect('Code font style', 'codeStyle', fontStyleOptions)}
          <NumberSetting
            label="Code text size"
            value={sizes.code}
            max={28}
            disabled={!ready}
            onChange={(codeSize) => update({ ...appearance, codeSize })}
          />
          <div className="appearance-row">
            <span>Source indentation guides</span>
            <AppearanceSelect
              label="Source indentation guides"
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
      </section>
      {error && (
        <p className="dialog-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

function HomeCardPreview({ columns }: { columns: number }) {
  return (
    <span
      className="home-column-preview"
      style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}
    >
      {Array.from({ length: columns * 2 }, (_, index) => (
        <i key={index} />
      ))}
    </span>
  );
}

export function HomePreferences({ settings }: { settings: ReturnType<typeof useAppearance> }) {
  const { appearance, update, ready, error } = settings;
  const columns = appearance.homeColumns ?? defaultHomeColumns;
  return (
    <div className="settings-groups">
      <section>
        <h4 className="settings-group-heading">Content width</h4>
        <div
          className="settings-card home-layout-choices"
          role="radiogroup"
          aria-label="Content width"
        >
          {[false, true].map((fullWidth) => (
            <PreviewChoice
              key={String(fullWidth)}
              name="home-page-layout"
              value={fullWidth ? 'full' : 'centered'}
              label={fullWidth ? 'Full width' : 'Centered'}
              checked={appearance.fullWidth === fullWidth}
              disabled={!ready}
              onChange={() => update({ ...appearance, fullWidth })}
            >
              <span className="home-page-preview" data-full-width={fullWidth}>
                <span className="home-preview-composer" />
                <HomeCardPreview columns={columns} />
              </span>
            </PreviewChoice>
          ))}
        </div>
      </section>
      <section>
        <h4 className="settings-group-heading">Cards per row</h4>
        <div className="settings-card home-column-card">
          <div className="home-column-choices" role="radiogroup" aria-label="Cards per row">
            {homeColumnOptions.map((count) => (
              <PreviewChoice
                key={count}
                name="home-columns"
                value={count}
                label={String(count)}
                checked={count === columns}
                disabled={!ready}
                onChange={() => update({ ...appearance, homeColumns: count })}
              >
                <HomeCardPreview columns={count} />
              </PreviewChoice>
            ))}
          </div>
        </div>
      </section>

      {error && (
        <p className="dialog-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

export function SchematicPreferences({ settings }: { settings: ReturnType<typeof useAppearance> }) {
  const { appearance, update, ready, error } = settings;
  return (
    <div className="settings-groups">
      <section>
        <h4 className="settings-group-heading">Canvas</h4>
        <div className="settings-card">
          <div className="appearance-row">
            <span>Left button drag (also applies to Layout)</span>
            <Select
              label="Left button drag"
              disabled={!ready}
              value={appearance.leftButtonDrag}
              displayValue={
                <span className="select-value">
                  {
                    {
                      'drag-any': 'Any object',
                      'drag-selected': 'Selected',
                      select: 'Select only',
                    }[appearance.leftButtonDrag]
                  }
                </span>
              }
              popupMatchWidth="content"
              options={[...leftButtonDragOptions]}
              onChange={(value) => {
                const option = leftButtonDragOptions.find((item) => item.value === value);
                if (option) update({ ...appearance, leftButtonDrag: option.value });
              }}
            />
          </div>
          <ToggleSetting
            label="Show subsheet previews"
            checked={appearance.showSubsheetPreviews ?? true}
            disabled={!ready}
            onChange={(showSubsheetPreviews) => update({ ...appearance, showSubsheetPreviews })}
          />
        </div>
      </section>
      {error && (
        <p className="dialog-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

export function LayoutPreferences({ settings }: { settings: ReturnType<typeof useAppearance> }) {
  const { appearance, update, ready, error, layoutPreferences } = settings;
  return (
    <div className="settings-groups">
      <section>
        <h4 className="settings-group-heading">Canvas</h4>
        <div className="settings-card">
          <ToggleSetting
            label="Show placement suggestions"
            checked={layoutPreferences.enabled}
            disabled={layoutPreferences.busy}
            onChange={layoutPreferences.update}
          />
          <ToggleSetting
            label="Show scale bar"
            checked={appearance.showLayoutScaleBar ?? true}
            disabled={!ready}
            onChange={(showLayoutScaleBar) => update({ ...appearance, showLayoutScaleBar })}
          />
        </div>
      </section>
      {layoutPreferences.error && (
        <p className="dialog-error" role="alert">
          {layoutPreferences.error}
        </p>
      )}
      {error && (
        <p className="dialog-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
