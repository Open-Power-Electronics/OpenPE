import { validateAnnotationImage, type AnnotationImage } from './agent-annotations';
import { utf8ByteLength } from '../api/utf8-byte-limit';

export const maxAgentFiles = 4;
export const maxAgentTextBytes = 128 * 1024;
export const maxAgentPdfBytes = 12 * 1024 * 1024;
export const maxAgentPdfPages = 64;
/** One page of extracted PDF text, as attached to a message. */
export const attachmentPage = (text: string, number: number) => `[Page ${number}]\n${text}`;
export const maxAgentImageBytes = 12 * 1024 * 1024;
export const imageExtensions = ['png', 'jpg', 'jpeg', 'webp'];
export const textExtensions = [
  'txt',
  'md',
  'csv',
  'tsv',
  'log',
  'json',
  'yaml',
  'yml',
  'toml',
  'xml',
  'ini',
  'c',
  'h',
  'cpp',
  'hpp',
  'py',
  'js',
  'ts',
  'm',
  'v',
  'vhd',
  'sv',
  'ino',
  'cir',
  'sp',
  'spi',
  'spice',
  'net',
  'asc',
  'sub',
  'kicad_pro',
  'kicad_sch',
  'kicad_pcb',
  'kicad_mod',
  'kicad_sym',
];
export type AgentFile =
  | { name: string; kind: 'text' | 'pdf-text'; text: string }
  | { name: string; kind: 'image'; image: AnnotationImage };

export function agentFileKind(name: string) {
  if (
    typeof name !== 'string' ||
    name.length > 200 ||
    name.trim() !== name ||
    /[/\\:\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/u.test(name) ||
    name.startsWith('.') ||
    !name.includes('.')
  )
    throw new Error('Choose a file with a valid display name and extension.');
  const ext = name.slice(name.lastIndexOf('.') + 1).toLowerCase();
  if (ext === 'pdf') return 'pdf-text';
  if (imageExtensions.includes(ext)) return 'image';
  if (textExtensions.includes(ext)) return 'text';
  throw new Error('Unsupported file. Choose a PNG, JPEG, WebP, PDF or UTF-8 text file.');
}

export function validateAgentFiles(value: unknown): asserts value is AgentFile[] | undefined {
  if (value === undefined) return;
  if (!Array.isArray(value) || value.length > maxAgentFiles)
    throw new Error('Attach up to four files per message.');
  let bytes = 0;
  for (const item of value) {
    if (
      !item ||
      typeof item !== 'object' ||
      Array.isArray(item) ||
      !Object.hasOwn(item, 'name') ||
      !Object.hasOwn(item, 'kind') ||
      Object.keys(item).length !== 3 ||
      item.kind !== agentFileKind(item.name) ||
      !Object.hasOwn(item, item.kind === 'image' ? 'image' : 'text')
    )
      throw new Error('Invalid file attachment.');
    if (item.kind === 'image') {
      validateAnnotationImage(item.image);
    } else {
      if (
        typeof item.text !== 'string' ||
        !item.text.length ||
        item.text.length > maxAgentTextBytes ||
        /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\ud800-\udfff]/u.test(item.text)
      )
        throw new Error('Choose nonempty UTF-8 text files up to 128 KiB without binary data.');
      bytes += utf8ByteLength(item.text);
      if (bytes > maxAgentTextBytes) throw new Error('Text attachments exceed 128 KiB in total.');
    }
  }
}

export function agentFileMetadata(files: readonly AgentFile[]) {
  return files.map((file) =>
    file.kind !== 'image'
      ? { name: file.name, kind: file.kind }
      : { name: file.name, kind: file.kind, width: file.image.width, height: file.image.height },
  );
}
