import { api } from '@/lib/bridge';
import {
  isAssemblyArchive,
  maxAssemblyBytes,
  readAssemblyArchive,
} from '@/lib/assembly/freecad/document';

// Only the mounted browser document keeps the original bytes for an
// unchanged download. Desktop retains its own archive in the project grant.
export type BrowserAssembly = Readonly<{ source: string; archive: Blob }>;

export async function readBrowserAssembly(
  file: File,
  read: (file: File) => Response,
  signal: AbortSignal,
): Promise<BrowserAssembly> {
  if (!/\.fcstd$/i.test(file.name)) throw new Error('Choose an Assembly .FCStd file.');
  if (file.size > maxAssemblyBytes) throw new Error('Assembly .FCStd exceeds 32 MB.');
  const bytes = new Uint8Array(await read(file).arrayBuffer());
  const source = isAssemblyArchive(bytes)
    ? readAssemblyArchive(bytes)
    : await (await api('model-cad/read-fcstd', { method: 'POST', body: bytes, signal })).text();
  return { source, archive: new Blob([bytes], { type: 'application/x-extension-fcstd' }) };
}
