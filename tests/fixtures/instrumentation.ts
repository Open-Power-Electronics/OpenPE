/** Equivalent gestures receive the same fresh UUID stream without changing production uid. */
export async function withStableIds<T>(operation: () => T | Promise<T>): Promise<T> {
  let sequence = 0;
  // A tracked mock retains call stacks and the geometry of past gestures.
  // Restore the exact property, including an inherited or enclosing generator.
  const previous = Object.getOwnPropertyDescriptor(crypto, 'randomUUID');
  crypto.randomUUID = () =>
    `00000000-0000-4000-8000-${(++sequence).toString(16).padStart(12, '0')}`;
  try {
    return await operation();
  } finally {
    if (previous) Object.defineProperty(crypto, 'randomUUID', previous);
    else delete (crypto as Partial<Crypto>).randomUUID;
  }
}

/** Count geometry work in one synchronous operation and restore Math.cos even on failure. */
export function countCosines<T>(operation: () => T) {
  const cosine = Math.cos;
  let count = 0;
  Math.cos = (value) => {
    count++;
    return cosine(value);
  };
  try {
    return { result: operation(), count };
  } finally {
    Math.cos = cosine;
  }
}
