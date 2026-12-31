import { StringDecoder } from 'node:string_decoder';

// Only prompt-free catalog exchanges get this record budget. Turn events
// and tool echoes retain their own, independent checks.
const modelRecordLimit = 16_000_000;
export const optionalModelWaitMs = 1500;

// Overlapping pages and aggregated upstream catalogs can repeat an ID. Keep
// the first display position and only controls supported by every explicit
// declaration. Missing effort metadata must not erase known choices.
export function includeModel(models, item) {
  const previous = models.get(item.id);
  if (!previous) return models.set(item.id, item);
  if (item.textInput === false) previous.textInput = false;
  if (item.efforts)
    previous.efforts = previous.efforts
      ? previous.efforts.filter((value) => item.efforts.includes(value))
      : item.efforts;
}

// Keep a large model list linear in the number of bytes read. In particular,
// never rescan the entire unfinished RPC line when a new pipe chunk arrives.
export function modelLines(consume, fail) {
  const decoder = new StringDecoder('utf8');
  let parts = [];
  let length = 0;
  let failed = false;
  function read(chunk) {
    if (failed) return;
    let start = 0;
    while (start < chunk.length) {
      const end = chunk.indexOf('\n', start);
      const part = chunk.slice(start, end < 0 ? undefined : end);
      length += part.length;
      if (length > modelRecordLimit) {
        failed = true;
        parts = [];
        return fail(new Error('The model catalog response exceeded the discovery limit.'));
      }
      if (part.length) parts.push(part);
      if (end < 0) break;
      if (parts.length) consume(parts.join(''));
      parts = [];
      length = 0;
      start = end + 1;
    }
  }
  return {
    write: (chunk) => read(decoder.write(chunk)),
    end: () => read(decoder.end() + '\n'),
  };
}
