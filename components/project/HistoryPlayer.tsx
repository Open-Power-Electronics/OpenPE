'use client';

import { useCallback, useLayoutEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import Select from '../Select';
import { Bot, Cog, Pause, Play, RotateCcw, SkipBack, SkipForward, UserRound } from 'lucide-react';
import { editorViewLabels } from '../EditorViewSwitch';
import { actorNames, historyTimeline, type HistoryPlayhead } from './history-playback';
import type { SessionFrame } from './history-session';

const speeds = ['0.5', '1', '2', '4'].map((value) => ({ value, label: value + '×' }));

const pixelsPerSecond = 25;
const maxZoom = 16;

const playbackViews = ['canvas', 'layout', '3d'] as const;

function useTimelineScale(total: number, zoom: number | null, change: (zoom: number) => void) {
  const viewport = useRef<HTMLDivElement>(null);
  const cursor = useRef(0);
  const anchor = useRef<{ time: number; x: number } | null>(null);
  const natural = (total / 1000) * pixelsPerSecond;
  const minZoom = Math.min(0.5, 120 / natural);
  // Leave the actor keys fixed beside the scrollable ruler and both lanes.
  const scale = Math.max(minZoom, zoom ?? Math.min(1, Math.max(0.4, 432 / natural)));
  const length = natural * scale;
  const resize = useCallback(
    (factor: number, pointer?: number) => {
      const el = viewport.current!;
      const width = el.clientWidth - 2;
      const next = Math.min(maxZoom, Math.max(minZoom, factor ? scale * factor : width / natural));
      if (next === scale) return;
      const playhead = cursor.current * length - el.scrollLeft;
      const x = pointer ?? (playhead >= 0 && playhead <= width ? playhead : width / 2);
      anchor.current = { time: Math.min(1, Math.max(0, (el.scrollLeft + x) / length)), x };
      change(next);
    },
    [change, scale, length, minZoom, natural],
  );

  // Zoom around the pointer or the playhead without seeking the design.
  useLayoutEffect(() => {
    const el = viewport.current!;
    const point = anchor.current;
    if (point) {
      el.scrollLeft = point.time * length - point.x;
      anchor.current = null;
    }
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      event.stopPropagation();
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? el.clientWidth : 1;
      const delta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
      if (!event.altKey && !event.ctrlKey && !event.metaKey) {
        el.scrollLeft += delta * unit;
        return;
      }
      resize(2 ** ((-delta * unit) / 240), event.clientX - el.getBoundingClientRect().left - 1);
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, [length, resize]);

  const follow = useCallback((progress: number) => {
    cursor.current = progress;
    const el = viewport.current;
    if (!el) return;
    const x = progress * (el.scrollWidth - 2);
    if (x < el.scrollLeft || x + 2 > el.scrollLeft + el.clientWidth)
      el.scrollLeft = x - el.clientWidth / 2;
  }, []);
  return { viewport, natural, length, resize, follow };
}

type PlayerProps = {
  clock: HistoryPlayhead;
  frames: SessionFrame[];
  current: SessionFrame;
  speed: string;
  zoom: number | null;
  onZoomChange: (zoom: number) => void;
  onSpeedChange: (value: string) => void;
  onToggle: () => void;
  playing: boolean;
  onPlaying: (playing: boolean) => void;
  onSeek: (id: string, progress: number) => void;
  onRewind: () => void;
  atTip: boolean;
  busy: boolean;
  disabled: boolean;
};

export default function HistoryPlayer({
  clock,
  frames,
  current,
  playing,
  speed,
  zoom,
  onZoomChange,
  onSpeedChange,
  onToggle,
  onPlaying,
  onSeek,
  onRewind,
  atTip,
  busy,
  disabled,
}: PlayerProps) {
  const end = frames.length - 1;
  const index = frames.findIndex((entry) => entry.id === current.id);
  const slider = useRef<HTMLInputElement>(null);
  const rail = useRef<HTMLDivElement>(null);
  const { segments, total, locate } = useMemo(() => historyTimeline(frames), [frames]);
  const fraction = (time: number) => (total ? (time / total) * 100 + '%' : '0%');
  const segment = segments[index];
  const id = frames[index]?.id;
  const playable = !disabled && end >= 0;
  const atLiveState = useSyncExternalStore(
    useCallback((notify) => clock.watch(id, notify), [clock, id]),
    () => atTip && clock.at(id) >= 1,
  );
  const { viewport, natural, length, resize, follow } = useTimelineScale(total, zoom, onZoomChange);
  const action = useRef({ onSeek, onPlaying });
  action.current = { onSeek, onPlaying };
  const nextId = frames[index + 1]?.id;
  useLayoutEffect(() => {
    if (!segment || !id) return;
    return clock.watch(id, (p, phase) => {
      const ms = Math.round(segment.start + p * segment.duration);
      if (slider.current) {
        slider.current.value = String(ms);
        if (phase !== slider.current.ariaDescription)
          slider.current.ariaDescription = phase ?? null;
      }
      follow(ms / total);
      rail.current?.style.setProperty('--history-progress', (ms / total) * 100 + '%');
    });
  }, [clock, id, segment, total, follow]);

  useLayoutEffect(() => {
    if (!playing || disabled || busy || !id || !segment) return;
    let last: number | undefined;
    let paint = requestAnimationFrame(tick);
    function tick(now: number) {
      // A slow read or GPU preparation pauses the clock. Cap long frames to
      // avoid skipping an entire operation after a blocked animation frame.
      const dt = last === undefined ? 0 : Math.min(80, now - last);
      last = now;
      const progress = clock.at(id) + (dt * Number(speed)) / segment.duration;
      clock.move(id, progress);
      if (progress < 1) paint = requestAnimationFrame(tick);
      else if (nextId) action.current.onSeek(nextId, 0);
      else action.current.onPlaying(false);
    }
    return () => {
      cancelAnimationFrame(paint);
    };
  }, [clock, playing, disabled, busy, speed, id, segment, nextId]);

  function seek(i: number, progress = 1) {
    if (disabled || !frames[i]) return;
    onPlaying(false);
    onSeek(frames[i].id, progress);
  }
  return (
    <div
      className="history-player"
      role="group"
      aria-label="History playback"
      style={{ width: `calc(${Math.round(natural)}px + var(--history-track-insets))` }}
      onKeyDown={(event) => {
        if (
          !playable ||
          event.defaultPrevented ||
          event.nativeEvent.isComposing ||
          event.nativeEvent.keyCode === 229 ||
          event.altKey ||
          event.metaKey ||
          event.ctrlKey ||
          !['=', '+', '-', '0'].includes(event.key)
        )
          return;
        event.preventDefault();
        event.stopPropagation();
        resize(event.key === '0' ? 0 : event.key === '-' ? 0.5 : 2);
      }}
    >
      <div className="history-transport">
        <button
          className="tool-button"
          title="Previous frame"
          aria-label="Previous frame"
          disabled={disabled || index <= 0}
          onClick={() => seek(index - 1)}
        >
          <SkipBack size={16} />
        </button>
        <button
          type="button"
          className="history-play"
          data-playing={playing || undefined}
          title={playing ? 'Pause' : 'Play'}
          aria-label={playing ? 'Pause history' : 'Play history'}
          disabled={!playable}
          onClick={onToggle}
        >
          {playing ? (
            <Pause size={16} fill="currentColor" aria-hidden />
          ) : (
            <Play size={16} fill="currentColor" aria-hidden />
          )}
        </button>
        <button
          className="tool-button"
          title="Next frame"
          aria-label="Next frame"
          disabled={disabled || index >= end}
          onClick={() => seek(index + 1)}
        >
          <SkipForward size={16} />
        </button>
        <div className="history-player-actions">
          <button
            type="button"
            className="tool-button"
            aria-label="Restore this point"
            title={atLiveState ? 'Already at the latest edit' : 'Restore this point and discard later changes'}
            disabled={!playable || busy || atLiveState}
            onClick={onRewind}
          >
            <RotateCcw size={16} aria-hidden />
          </button>
          <Select
            active={playable}
            label="Playback speed"
            popupClassName="history-menu"
            value={speed}
            options={speeds}
            onChange={onSpeedChange}
            compact
            showChevron={false}
            disabled={!playable}
            popupPlacement="top-start"
            popupMatchWidth="content"
          />
        </div>
      </div>
      <div className="history-strip">
        <div className="history-actors">
          <span
            title="Human"
            role="img"
            aria-label="Human"
            data-active={current.mark.actor === 'human' || undefined}
          >
            <UserRound size={14} aria-hidden />
          </span>
          <span
            title="Agent"
            role="img"
            aria-label="Agent"
            data-active={current.mark.actor === 'agent' || undefined}
          >
            <Bot size={15} aria-hidden />
          </span>
        </div>
        <div ref={viewport} className="history-timeline">
          <div className="history-track" style={{ width: length + 2 }}>
            <div ref={rail} className="history-rail" aria-hidden="true">
              <div className="history-lanes">
                <div className="history-lane" data-actor="human" />
                <div className="history-lane" data-actor="agent" />
                {frames.map((entry, i) => {
                  const actor = entry.mark.actor;
                  const part = segments[i];
                  return (
                    <span
                      key={entry.id}
                      className="history-segment"
                      data-actor={actor}
                      data-view={entry.mark.mode}
                      data-active={index === i || undefined}
                      style={{ left: fraction(part.start), width: fraction(part.duration) }}
                    >
                      {actor === 'system' && (part.duration * length) / total >= 16 && (
                        <Cog size={13} aria-hidden />
                      )}
                    </span>
                  );
                })}
              </div>
            </div>
            <input
              ref={slider}
              autoFocus
              type="range"
              min={0}
              max={Math.max(1, total)}
              step={1}
              aria-label="History timeline"
              aria-keyshortcuts="Plus - 0 Home End Space"
              title="Wheel to scroll · Alt or Ctrl + wheel to zoom · + / − to zoom · 0 to fit"
              disabled={!playable}
              aria-valuetext={`${index + 1} / ${frames.length} · ${actorNames[current.mark.actor]} · ${editorViewLabels[current.mark.mode]} · ${new Date(current.mark.time).toLocaleString()}`}
              onInput={(event) => {
                const { index, progress } = locate(event.currentTarget.valueAsNumber);
                seek(index, progress);
              }}
              onPointerDown={() => onPlaying(false)}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) {
                  event.preventDefault();
                  return;
                }
                if (event.altKey || event.metaKey || event.ctrlKey) return;
                if (
                  ['Home', 'End', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(
                    event.key,
                  )
                ) {
                  event.preventDefault();
                  if (event.key === 'Home') seek(0, 0);
                  else if (event.key === 'End') seek(end);
                  else
                    seek(index + (event.key === 'ArrowLeft' || event.key === 'ArrowDown' ? -1 : 1));
                }
                if (event.key === ' ') {
                  event.preventDefault();
                  if (!event.repeat) onToggle();
                }
              }}
            />
          </div>
        </div>
      </div>
      <div className="history-view-key" role="group" aria-label="View colors">
        {playbackViews.map((mode) => (
          <span key={mode} data-view={mode} aria-current={current.mark.mode === mode || undefined}>
            {editorViewLabels[mode]}
          </span>
        ))}
      </div>
    </div>
  );
}
