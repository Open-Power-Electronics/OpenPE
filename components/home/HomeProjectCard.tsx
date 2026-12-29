'use client';

import { useEffect, useRef, useState, type ReactElement } from 'react';
import {
  ArrowRight,
  Ellipsis,
  FolderOpen,
  ListMinus,
  Pencil,
  Pin,
  PinOff,
  Star,
} from 'lucide-react';
import type { RecentProject } from '@/lib/bridge';
import CanvasContextMenu from '../CanvasContextMenu';
import SchematicThumbnail from '../schematic/SchematicThumbnail';
import { guardButtonActivation } from '../button-activation';

export default function HomeProjectCard({
  entry,
  active,
  recent,
  revision,
  loadPreview,
  onOpen,
  isStarred,
  onToggleStar,
  onRename,
  onError,
}: {
  entry: RecentProject;
  active: boolean;
  recent: boolean;
  revision: number;
  loadPreview?: (id: string) => Promise<ReactElement>;
  onOpen: (id: string) => void;
  isStarred: (id: string) => boolean;
  onToggleStar: (id: string) => Promise<void>;
  onRename: (id: string) => void;
  onError: (message: string) => void;
}) {
  const target = useRef<HTMLButtonElement>(null);
  const [visible, setVisible] = useState(false);
  const [preview, setPreview] = useState<ReactElement | null>(null);
  const [previewError, setPreviewError] = useState('');
  const native = entry.id.startsWith('recent:');
  const discovered = entry.id.startsWith('local-');
  const hostPreview = native || discovered;
  const starred = isStarred(entry.id);
  useEffect(() => {
    if (!active || hostPreview || !loadPreview || preview) return;
    let activeRequest = true;
    const idle = window.requestIdleCallback(
      () => {
        void loadPreview(entry.id)
          .then((drawing) => {
            if (!activeRequest) return;
            setPreview(drawing);
            setPreviewError('');
          })
          .catch(() => {
            if (activeRequest) setPreviewError('Preview unavailable.');
          });
      },
      { timeout: 500 },
    );
    return () => {
      activeRequest = false;
      window.cancelIdleCallback(idle);
    };
  }, [active, hostPreview, loadPreview, entry.id, preview]);
  useEffect(() => {
    if (!active || !hostPreview || !target.current) return;
    const observer = new IntersectionObserver(([item]) => setVisible(item.isIntersecting), {
      rootMargin: '160px',
    });
    observer.observe(target.current);
    return () => observer.disconnect();
  }, [active, hostPreview]);
  useEffect(() => {
    if (!active || !visible || !hostPreview) return;
    const fetchPreview = native ? window.openpe?.previewRecent : window.openpe?.previewExample;
    if (!fetchPreview) return;
    let current = true;
    void fetchPreview(entry.id)
      .then((circuit) => {
        if (!current) return;
        setPreview(<SchematicThumbnail circuit={circuit} />);
        setPreviewError('');
      })
      .catch((error: unknown) => {
        if (!current) return;
        setPreview(null);
        setPreviewError(error instanceof Error ? error.message : 'Preview unavailable.');
      });
    return () => {
      current = false;
    };
  }, [active, visible, hostPreview, native, entry.id, revision]);
  return (
    <div className="home-project-card">
      <button
        ref={target}
        className="home-example"
        onClick={() => onOpen(entry.id)}
        onKeyDown={guardButtonActivation}
        onKeyUp={guardButtonActivation}
        aria-label={`Open ${entry.title}${native ? '' : ' example'}`}
        aria-description={entry.pinned ? `Pinned · ${entry.description}` : entry.description}
      >
        {recent && entry.pinned && (
          <Pin size={16} className="home-example-pin" aria-label="Pinned" />
        )}
        <div className="home-example-preview" aria-hidden="true">
          {preview ??
            (previewError ? (
              <span title={previewError}>Preview unavailable</span>
            ) : (
              <FolderOpen style={{ width: 32, height: 32 }} />
            ))}
        </div>
        <div className="home-example-description">
          <div className="home-example-heading">
            <h3>{entry.title}</h3>
            <ArrowRight size={18} className="home-example-arrow" aria-hidden="true" />
          </div>
          <small style={{ overflowWrap: 'anywhere' }}>{entry.description}</small>
        </div>
      </button>
      <button
        type="button"
        className="icon-button home-project-star"
        aria-label={`Star ${entry.title}`}
        aria-pressed={starred}
        title={starred ? 'Unstar project' : 'Star project'}
        onKeyDown={guardButtonActivation}
        onKeyUp={guardButtonActivation}
        onClick={async () => {
          try {
            await onToggleStar(entry.id);
            onError('');
          } catch (error) {
            onError(error instanceof Error ? error.message : 'Could not update starred projects.');
          }
        }}
      >
        <Star size={16} aria-hidden="true" fill={starred ? 'currentColor' : 'none'} />
      </button>
      <CanvasContextMenu
        target={target}
        active={active && recent}
        identity={entry.id}
        label="Recent project actions"
        trigger={{
          label: 'Project actions',
          description: entry.title,
          className: 'icon-button home-project-actions',
          icon: Ellipsis,
        }}
        onError={onError}
        actions={[
          {
            id: 'pin-recent',
            group: 'organize',
            label: entry.pinned ? 'Unpin' : 'Pin',
            icon: entry.pinned ? PinOff : Pin,
            disabled: typeof window === 'undefined' || !window.openpe,
            run: async () => {
              await window.openpe!.pinRecent(
                native ? entry.id : `default:${entry.id}`,
                !entry.pinned,
              );
              onError('');
            },
          },
          {
            id: 'rename-recent',
            group: 'organize',
            label: 'Rename',
            icon: Pencil,
            run: () => onRename(entry.id),
          },
          {
            id: 'remove-recent',
            group: 'remove',
            label: 'Remove from Recent',
            icon: ListMinus,
            description: entry.pinned ? 'Unpin this project first' : 'Keep the files on disk',
            disabled: !!entry.pinned || typeof window === 'undefined' || !window.openpe,
            run: async () => {
              await window.openpe!.removeRecent(native ? entry.id : `default:${entry.id}`);
              onError('');
            },
          },
        ]}
      />
    </div>
  );
}
