import {
  agentFileKind,
  maxAgentFiles,
  maxAgentImageBytes,
  maxAgentPdfBytes,
  maxAgentTextBytes,
  validateAgentFiles,
  type AgentFile,
} from '@/lib/agent-files';

import { api } from '@/lib/bridge';

function checkImageHeader(bytes: Uint8Array, extension: string) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (offset: number, size: number) =>
    String.fromCharCode(...bytes.subarray(offset, offset + size));
  const check = (width: number, height: number) => {
    if (!width || !height || width * height > 40_000_000 || Math.max(width, height) > 16384)
      throw new Error('Choose an image up to 40 megapixels and 16,384 pixels per side.');
  };
  if (
    bytes.length >= 24 &&
    extension === 'png' &&
    tag(0, 8) === '\x89PNG\r\n\x1a\n' &&
    tag(12, 4) === 'IHDR'
  )
    return check(view.getUint32(16), view.getUint32(20));
  if (bytes.length >= 30 && extension === 'webp' && tag(0, 4) === 'RIFF' && tag(8, 4) === 'WEBP') {
    const kind = tag(12, 4);
    if (kind === 'VP8X')
      return check(1 + (view.getUint32(24, true) & 0xffffff), 1 + (view.getUint32(26, true) >>> 8));
    if (kind === 'VP8 ')
      return check(view.getUint16(26, true) & 0x3fff, view.getUint16(28, true) & 0x3fff);
    if (kind === 'VP8L')
      return check(
        1 + (view.getUint16(21, true) & 0x3fff),
        1 + ((view.getUint32(21, true) >>> 14) & 0x3fff),
      );
  }
  if ((extension === 'jpg' || extension === 'jpeg') && tag(0, 2) === '\xff\xd8') {
    let i = 2;
    while (i + 9 < bytes.length && bytes[i] === 255) {
      while (bytes[i] === 255) i++;
      if (i + 7 >= bytes.length) break;
      const marker = bytes[i++];
      const length = view.getUint16(i);
      if (length < 2 || i + length > bytes.length || marker === 0xda) break;
      if ([0xc0, 0xc1, 0xc2].includes(marker) && length >= 7)
        return check(view.getUint16(i + 5), view.getUint16(i + 3));
      i += length;
    }
  }
  throw new Error('The image does not match its format. Choose a PNG, JPEG or WebP image.');
}

async function readFile(file: File, signal: AbortSignal): Promise<AgentFile> {
  const { name, size } = file;
  const kind = agentFileKind(name);
  if (!size) throw new Error('Empty files cannot be attached.');
  if (kind === 'pdf-text') {
    if (size > maxAgentPdfBytes) throw new Error('Choose a PDF up to 12 MiB.');
    const response = await api('chat/pdf-text', {
      method: 'POST',
      headers: { 'Content-Type': 'application/pdf' },
      body: file,
      signal,
    });
    const { text } = await response.json();
    return { name, kind, text };
  }
  if (kind === 'text') {
    if (size > maxAgentTextBytes) throw new Error('Choose a text file up to 128 KiB.');
    const data = await file.arrayBuffer();
    try {
      return { name, kind, text: new TextDecoder('utf-8', { fatal: true }).decode(data) };
    } catch {
      throw new Error('Save the text file as UTF-8 before attaching it.');
    }
  }
  if (size > maxAgentImageBytes) throw new Error('Choose an image up to 12 MiB.');
  const bytes = new Uint8Array(await file.arrayBuffer());
  checkImageHeader(bytes, name.slice(name.lastIndexOf('.') + 1).toLowerCase());
  const bitmap = await createImageBitmap(new Blob([bytes])).catch(() => {
    throw new Error('This image could not be decoded.');
  });
  try {
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Image conversion is unavailable.');
    let scale = Math.min(1, 1600 / bitmap.width, 1200 / bitmap.height);
    for (let i = 0; i < 8; i++) {
      const width = (canvas.width = Math.max(1, Math.floor(bitmap.width * scale)));
      const height = (canvas.height = Math.max(1, Math.floor(bitmap.height * scale)));
      context.imageSmoothingQuality = 'high';
      context.drawImage(bitmap, 0, 0, width, height);
      const dataUrl = canvas.toDataURL('image/png');
      if (dataUrl.length <= 1_000_000) return { name, kind, image: { width, height, dataUrl } };
      scale *= 0.75;
    }
    throw new Error('Choose a smaller image.');
  } finally {
    bitmap.close();
  }
}

export async function readAgentFiles(current: AgentFile[], selection: File[], signal: AbortSignal) {
  if (selection.length + current.length > maxAgentFiles)
    throw new Error('Attach up to four files per message.');
  const next = current.slice();
  for (const [index, file] of selection.entries()) {
    try {
      signal.throwIfAborted();
      next.push(await readFile(file, signal));
      validateAgentFiles(next);
    } catch (error) {
      const reason =
        error instanceof Error && !(error instanceof DOMException)
          ? error.message
          : 'The file could not be read.';
      throw new Error(
        selection.length > 1 ? `File ${index + 1} of ${selection.length}. ${reason}` : reason,
      );
    }
  }
  return next;
}
