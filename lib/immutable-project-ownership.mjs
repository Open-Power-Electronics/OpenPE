// Editor code and generated validators share this private registry. Only the
// detaching copier, fresh text parser and fresh contour decoder record nodes.
// Caller freezing is inert. Ownership certifies immutability, never validity.
// Keep at most one successful schema check alongside each owned node. A
// different validator must check it again, even if the data is identical.
const ownedNodes = new WeakMap();

/** @param {object} value */
export function isOwnedProjectNode(value) {
  return ownedNodes.has(value);
}

/** @param {object} value */
export function recordOwnedProjectNode(value) {
  ownedNodes.set(value, null);
}

export function wasValidatedOwned(validator, value) {
  return typeof validator === 'function' && ownedNodes.get(value) === validator;
}

export function rememberValidatedOwned(validator, value, valid) {
  if (valid && ownedNodes.has(value)) ownedNodes.set(value, validator);
  return valid;
}
