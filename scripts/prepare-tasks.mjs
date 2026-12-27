// Stop assigning work after a failure, but let active writers finish before
// their caller closes a worker pool or removes a temporary file.
export async function prepareTasks(items, limit, prepare) {
  if (!Number.isSafeInteger(limit) || limit < 1) throw new RangeError('Invalid preparation limit.');
  let next = 0;
  const errors = [];
  async function worker() {
    while (!errors.length && next < items.length) {
      try {
        await prepare(items[next++]);
      } catch (error) {
        errors.push(error);
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(items.length, limit) }, worker));
  if (errors.length === 1) throw errors[0];
  if (errors.length) throw new AggregateError(errors, 'Resource preparation failed.');
}
