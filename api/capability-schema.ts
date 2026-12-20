/** An interpreted, bounded JSON Schema subset for the runtime capability catalog.
 * Project documents keep their generated validators. No eval/code generation is
 * used here, so registration works under the desktop renderer's strict CSP. */
export type CapabilityValidation = { valid: boolean; error: string };
type Check = (value: unknown, path: string, budget: { nodes: number; depth: number }) => string;
const keywords = new Set([
  'type',
  'properties',
  'required',
  'additionalProperties',
  'items',
  'minItems',
  'maxItems',
  'uniqueItems',
  'minProperties',
  'maxProperties',
  'minLength',
  'maxLength',
  'pattern',
  'minimum',
  'maximum',
  'exclusiveMinimum',
  'exclusiveMaximum',
  'multipleOf',
  'enum',
  'const',
  'anyOf',
  'oneOf',
  'allOf',
  'not',
  'description',
  'title',
  'default',
  'examples',
]);
function plain(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === null || prototype === Object.prototype;
}
const types: Record<string, (value: unknown) => boolean> = {
  null: (value) => value === null,
  boolean: (value) => typeof value === 'boolean',
  string: (value) => typeof value === 'string',
  number: Number.isFinite,
  integer: Number.isSafeInteger,
  array: Array.isArray,
  object: plain,
};
const canonical = (value: unknown): string =>
  value && typeof value === 'object'
    ? JSON.stringify(value, (_key, item) =>
        plain(item)
          ? Object.fromEntries(
              Object.keys(item)
                .sort()
                .map((key) => [key, item[key]]),
            )
          : item,
      )
    : JSON.stringify(value);

function validLength(value: string, min: number, max: number) {
  // A Unicode code point occupies one or two UTF-16 code units.
  if (value.length < min || value.length > 2 * max) return false;
  if (value.length >= 2 * min - 1 && value.length <= max) return true;
  let length = 0;
  for (const _character of value) if (++length > max) return false;
  return length >= min;
}

export function compileCapabilitySchema(schema: unknown): (value: unknown) => CapabilityValidation {
  function compile(raw: unknown, depth = 0): Check {
    if (depth > 64) throw new Error('Capability schema nesting exceeds the supported depth.');
    if (raw === true) return () => '';
    if (raw === false) return (_value, path) => `${path} is not accepted`;
    if (!plain(raw)) throw new Error('Capability schemas must be JSON objects or booleans.');
    const s = raw as Record<string, any>;
    for (const key of Object.keys(s))
      if (!keywords.has(key)) throw new Error(`Unsupported capability schema keyword: ${key}.`);
    const accepted: string[] =
      s.type === undefined ? [] : Array.isArray(s.type) ? s.type : [s.type];
    const typeChecks = Array.from(accepted, (type) => {
      if (typeof type !== 'string' || !Object.hasOwn(types, type))
        throw new Error('Invalid capability schema type.');
      return types[type];
    });
    const isType =
      typeChecks.length > 1
        ? (value: unknown) => typeChecks.some((check) => check(value))
        : typeChecks[0];
    for (const key of [
      'minItems',
      'maxItems',
      'minProperties',
      'maxProperties',
      'minLength',
      'maxLength',
    ]) {
      if (s[key] !== undefined && (!Number.isSafeInteger(s[key]) || s[key] < 0))
        throw new Error(`Invalid schema ${key}.`);
    }
    for (const key of ['minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum']) {
      if (s[key] !== undefined && (typeof s[key] !== 'number' || !Number.isFinite(s[key])))
        throw new Error(`Invalid schema ${key}.`);
    }
    if (
      s.multipleOf !== undefined &&
      (typeof s.multipleOf !== 'number' || !Number.isFinite(s.multipleOf) || s.multipleOf <= 0)
    )
      throw new Error('Invalid schema multipleOf.');
    if (
      s.required !== undefined &&
      (!Array.isArray(s.required) || s.required.some((key: unknown) => typeof key !== 'string'))
    )
      throw new Error('Invalid schema required fields.');
    if (s.properties !== undefined && !plain(s.properties))
      throw new Error('Invalid schema properties.');
    if (s.enum !== undefined && (!Array.isArray(s.enum) || !s.enum.length))
      throw new Error('Invalid schema enum.');
    if (s.uniqueItems !== undefined && typeof s.uniqueItems !== 'boolean')
      throw new Error('Invalid schema uniqueItems.');
    const properties = new Map<string, Check>(
      Object.entries(s.properties ?? {}).map(([key, value]) => [key, compile(value, depth + 1)]),
    );
    const additional =
      s.additionalProperties === undefined ? null : compile(s.additionalProperties, depth + 1);
    const items = s.items === undefined ? null : compile(s.items, depth + 1);
    const alternatives = (key: string): Check[] => {
      if (s[key] === undefined) return [];
      if (!Array.isArray(s[key]) || !s[key].length) throw new Error(`Invalid schema ${key}.`);
      return s[key].map((value: unknown) => compile(value, depth + 1));
    };
    const any = alternatives('anyOf'),
      one = alternatives('oneOf'),
      all = alternatives('allOf');
    const not = s.not === undefined ? null : compile(s.not, depth + 1);
    if (s.pattern !== undefined && (typeof s.pattern !== 'string' || s.pattern.length > 512))
      throw new Error('Invalid schema pattern.');
    const pattern = s.pattern === undefined ? null : new RegExp(s.pattern, 'u');
    const minLength = s.minLength ?? 0;
    const maxLength = s.maxLength ?? Infinity;
    const required: string[] = s.required ?? [];
    const enumeration = s.enum?.map(canonical) as string[] | undefined;
    const constant = Object.hasOwn(s, 'const') ? canonical(s.const) : undefined;
    return (value, path, budget) => {
      if (++budget.nodes > 2000000 || ++budget.depth > 128)
        throw new Error('Capability input exceeds the supported complexity.');
      try {
        if (isType && !isType(value)) return `${path} must be ${accepted.join(' or ')}`;
        if (enumeration && !enumeration.includes(canonical(value)))
          return `${path} must match an allowed value`;
        if (constant !== undefined && constant !== canonical(value))
          return `${path} must match its fixed value`;
        if (all.length)
          for (const check of all) {
            const result = check(value, path, budget);
            if (result) return result;
          }
        if (any.length && !any.some((check) => !check(value, path, budget)))
          return `${path} does not match any supported shape`;
        if (one.length) {
          let matches = 0;
          for (const check of one) if (!check(value, path, budget)) matches++;
          if (matches !== 1) return `${path} must match exactly one supported shape`;
        }
        if (not && !not(value, path, budget)) return `${path} matches a forbidden shape`;
        if (typeof value === 'number') {
          if (!Number.isFinite(value)) return `${path} must be finite`;
          if (s.multipleOf !== undefined) {
            const quotient = value / s.multipleOf;
            // Match the generated document validators' multipleOfPrecision: 4.
            if (!Number.isFinite(quotient) || Math.abs(Math.round(quotient) - quotient) > 1e-4)
              return `${path} has unsupported precision`;
          }
          if (
            (s.minimum !== undefined && value < s.minimum) ||
            (s.maximum !== undefined && value > s.maximum) ||
            (s.exclusiveMinimum !== undefined && value <= s.exclusiveMinimum) ||
            (s.exclusiveMaximum !== undefined && value >= s.exclusiveMaximum)
          )
            return `${path} is outside the supported bounds`;
        } else if (typeof value === 'string') {
          if (!validLength(value, minLength, maxLength)) return `${path} has an unsupported length`;
          if (pattern && !pattern.test(value))
            return `${path} does not match the supported pattern`;
        } else if (Array.isArray(value)) {
          if (
            (s.minItems !== undefined && value.length < s.minItems) ||
            (s.maxItems !== undefined && value.length > s.maxItems)
          )
            return `${path} has an unsupported item count`;
          const unique = s.uniqueItems ? new Set<string>() : undefined;
          for (let index = 0; index < value.length; index++) {
            if (!(index in value)) return `${path} must not contain sparse items`;
            if (unique) {
              const key = canonical(value[index]);
              if (unique.has(key)) return `${path} must contain unique items`;
              unique.add(key);
            }
            if (items) {
              const result = items(value[index], `${path}/${index}`, budget);
              if (result) return result;
            }
          }
        } else if (plain(value)) {
          const keys = Object.keys(value);
          if (
            (s.minProperties !== undefined && keys.length < s.minProperties) ||
            (s.maxProperties !== undefined && keys.length > s.maxProperties)
          )
            return `${path} has an unsupported property count`;
          for (const key of required)
            if (!Object.hasOwn(value, key)) return `${path} requires ${key}`;
          for (const key of keys) {
            if (key === '__proto__' || key === 'prototype' || key === 'constructor')
              return `${path} contains a reserved field`;
            const property = properties.get(key);
            if (!property && s.additionalProperties === false)
              return `${path} must not contain additional properties`;
            const check = property ?? additional;
            if (check) {
              const result = check(value[key], `${path}/${key.slice(0, 160)}`, budget);
              if (result) return result;
            }
          }
        }
        return '';
      } finally {
        budget.depth--;
      }
    };
  }
  const check = compile(schema);
  return (value) => {
    try {
      const error = check(value, '/', { nodes: 0, depth: 0 });
      return { valid: !error, error };
    } catch (error) {
      return { valid: false, error: (error as Error).message };
    }
  };
}
