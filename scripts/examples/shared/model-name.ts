import path from 'node:path';
import { modelReferenceKey } from '../../../lib/example-model-paths';

// A portable basename can already identify a different pinned model during Save as.
export function portableModelName(file: string, hash: string) {
  const name = path.basename(file);
  const known = modelReferenceKey(name);
  return known !== name && known !== hash
    ? name.replace(/\.step$/, '-' + hash.slice(0, 8) + '.step')
    : name;
}
