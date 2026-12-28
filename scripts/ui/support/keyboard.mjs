// This callback runs in the page through locator.evaluate.
export function keyDownPrevented(element, properties) {
  const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...properties });
  element.dispatchEvent(event);
  return event.defaultPrevented;
}
