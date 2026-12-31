// ACP groups can occur between ordinary choices. Visit them in place so the
// catalog and the native effort slider keep the provider's advertised order.
export function acpSelectOptions(entries, limit, invalid) {
  const choices = [];
  let visited = 0;
  function collect(items, depth) {
    if (!Array.isArray(items) || depth > 16 || visited + items.length > 2 * limit) throw invalid();
    visited += items.length;
    for (const item of items) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) throw invalid();
      if (item.options !== undefined) {
        if (item.value !== undefined) throw invalid();
        collect(item.options, depth + 1);
      } else {
        if (choices.length === limit) throw invalid();
        choices.push(item);
      }
    }
  }
  collect(entries, 0);
  return choices;
}
