'use client';

import { useImperativeHandle, useRef, useState, type Ref } from 'react';
import {
  defaultRenderSettings,
  studioColors,
  studioLamps,
  type ModelRenderSettings as Settings,
  type RenderColor,
} from './model-render-settings';
import ColorField, { parseHexColor } from '../../ColorField';
import { RenderParameter } from './ModelRenderControls';
import useCanvasBrightness from '../../useCanvasBrightness';
import { saveModelRenderSettings, useModelRenderSettings } from './useModelRenderSettings';

export type RenderSettingsHandle = { save: () => boolean; reset: () => void };
const lampNames = { key: 'Key light', fill: 'Fill light', rim: 'Rim light' };

export default function ModelRenderSettings({ ref }: { ref: Ref<RenderSettingsHandle> }) {
  const saved = useModelRenderSettings();
  const [draft, setDraft] = useState<Settings | null>(null);
  const [texts, setTexts] = useState<Partial<Record<RenderColor, string>>>({});
  const [error, setError] = useState('');
  const composing = useRef(false);
  const surface = useRef<HTMLSpanElement>(null);
  const dark = useCanvasBrightness(surface);
  const settings = draft ?? saved ?? defaultRenderSettings;
  const colors = { ...settings, ...studioColors(settings, dark) };
  const disabled = !saved && !draft;

  function edit(changes: Partial<Settings>) {
    setError('');
    setDraft({ ...settings, ...changes });
  }
  function clearText(key: RenderColor) {
    setError('');
    setTexts((current) => ({ ...current, [key]: undefined }));
  }
  useImperativeHandle(ref, () => ({
    reset() {
      if (composing.current) return;
      setTexts({});
      setDraft(defaultRenderSettings);
      setError('');
    },
    save() {
      if (composing.current) return false;
      const next = { ...settings };
      let changed = draft !== null;
      for (const key of Object.keys(texts) as RenderColor[]) {
        const text = texts[key];
        if (text === undefined) continue;
        const color = parseHexColor(text);
        if (!color) {
          setError('Enter a six-digit HEX color for each Render color.');
          return false;
        }
        if (color !== settings[key]) {
          next[key] = color;
          changed = true;
        }
      }
      try {
        if (changed) saveModelRenderSettings(next);
        setDraft(null);
        setTexts({});
        setError('');
        return true;
      } catch {
        setError('Could not save Render settings. Try again.');
        return false;
      }
    },
  }));
  function color(key: RenderColor, label: string) {
    return (
      <ColorField
        label={`${label} picker`}
        hexLabel={label}
        value={colors[key]}
        text={texts[key]}
        composing={composing}
        disabled={disabled}
        resetDisabled={settings[key] === defaultRenderSettings[key]}
        onEdit={(text) => {
          setError('');
          setTexts((current) => ({ ...current, [key]: text }));
        }}
        onChange={(value) => {
          clearText(key);
          if (value !== settings[key]) edit({ [key]: value });
        }}
        onCancel={() => clearText(key)}
        onReset={() => {
          clearText(key);
          edit({ [key]: defaultRenderSettings[key] });
        }}
      />
    );
  }
  function power(key: (typeof studioLamps)[number] | 'environment', label: string) {
    return (
      <div className="appearance-range">
        <input
          type="range"
          min={0}
          max={200}
          aria-label={label}
          aria-valuetext={`${settings[key]}%`}
          value={settings[key]}
          disabled={disabled}
          onKeyDown={(event) => {
            if (
              composing.current ||
              event.nativeEvent.isComposing ||
              event.nativeEvent.keyCode === 229
            )
              event.preventDefault();
          }}
          onChange={(event) => edit({ [key]: event.currentTarget.valueAsNumber })}
        />
        <output>{settings[key]}%</output>
      </div>
    );
  }
  return (
    <div
      className="settings-pane-content render-settings"
      onCompositionStart={() => {
        composing.current = true;
      }}
      onCompositionEnd={() => {
        composing.current = false;
      }}
    >
      <span ref={surface} hidden style={{ backgroundColor: 'var(--canvas)' }} />
      <div className="settings-section-header">
        <h3 className="settings-section-heading">Render</h3>
      </div>
      {disabled && (
        <p role="alert" className="dialog-error">
          Could not read Render settings. Reset to restore defaults.
        </p>
      )}
      {error && (
        <p role="alert" className="dialog-error">
          {error}
        </p>
      )}
      <div className="workspace-settings">
        <section>
          <h4 className="settings-group-heading">Image quality</h4>
          <div className="appearance-card appearance-group">
            <RenderParameter
              field="samples"
              settings={settings}
              disabled={disabled}
              onChange={edit}
            />
            <RenderParameter
              field="scale"
              settings={settings}
              disabled={disabled}
              onChange={edit}
            />
          </div>
        </section>
        <section>
          <h4 className="settings-group-heading">Studio</h4>
          <div className="appearance-card appearance-group">
            <div className="appearance-row">
              <span>Background</span>
              {color('background', 'Studio background')}
            </div>
            <div className="appearance-row">
              <span>Floor</span>
              {color('floor', 'Floor color')}
            </div>
          </div>
        </section>
        <section>
          <h4 className="settings-group-heading">Lighting</h4>
          <div className="appearance-card appearance-group">
            {studioLamps.map((lamp) => (
              <div key={lamp} className="appearance-row render-light">
                <span>{lampNames[lamp]}</span>
                {power(lamp, `${lampNames[lamp]} intensity`)}
                {color(`${lamp}Color`, `${lampNames[lamp]} color`)}
              </div>
            ))}
            <div className="appearance-row render-light">
              <span>Ambient light</span>
              {power('environment', 'Ambient light')}
            </div>
            <RenderParameter
              field="rotation"
              settings={settings}
              disabled={disabled}
              onChange={edit}
            />
          </div>
        </section>
      </div>
    </div>
  );
}
