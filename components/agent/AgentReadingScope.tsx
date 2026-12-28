'use client';
import type { Ref } from 'react';
import { FolderOpen, FolderX, X } from 'lucide-react';
import { guardButtonActivation } from '../button-activation';
import type { ReadingScope } from '../project/useProjectFolder';

/** Why the Agent gets nothing from the folder, with what to do about it on hover. */
const problems = {
  missing: ['Folder not found', 'It may have been moved, renamed or disconnected.'],
  'no-git': [
    'Git not found',
    'Files that Git ignores stay private. Install Git and restart OpenPE, or choose another folder.',
  ],
  unreadable: [
    'Git cannot read it',
    'Files that Git ignores stay private. Check the repository with Git, or choose another folder.',
  ],
  ignored: ['Ignored by Git', 'Files that Git ignores stay private. Choose another folder.'],
} as const;

/** The folder the Agent can search beside the open design. Shown once one is chosen. */
export default function AgentReadingScope({
  scope: { name, missing, withheld, onClear },
  active,
  clearControl,
}: {
  scope: ReadingScope;
  active: boolean;
  /** The row leaves with its control, so its owner takes the focus back. */
  clearControl: Ref<HTMLButtonElement>;
}) {
  const problem = missing ? problems.missing : withheld && problems[withheld];
  const Icon = problem ? FolderX : FolderOpen;
  return (
    <div className="agent-reading-scope" role="group" aria-label="Project folder">
      <span>Reads</span>
      <Icon size={14} aria-hidden="true" />
      <strong title={name}>{name}</strong>
      {problem && <small title={problem[1]}>{problem[0]}</small>}
      <button
        ref={clearControl}
        type="button"
        aria-label="Stop using project folder"
        aria-description="The Agent stops reading this folder. Its files stay where they are."
        title="Stop using project folder"
        onKeyDown={guardButtonActivation}
        onKeyUp={guardButtonActivation}
        onClick={() => {
          if (active) void onClear();
        }}
      >
        <X size={13} aria-hidden="true" />
      </button>
    </div>
  );
}
