// Editor code and generated validators share this private registry. Only the
// detaching copier, fresh text parser and fresh contour decoder record nodes.
// Caller freezing is inert. Ownership certifies immutability, never validity.
const ownedNodes = new WeakSet();

/** @param {object} value */
export function isOwnedProjectNode(value) {
  return ownedNodes.has(value);
}

/** @param {object} value */
export function recordOwnedProjectNode(value) {
  ownedNodes.add(value);
}
