import { flushSync } from 'react-dom';
import { scheduleProjectSteps } from '../project/project-preparation';

/** A new input can finish the same job synchronously before dispatch,
 * so key repeat, picking the moved part, Save and Undo see the right document. */
export function scheduleSchematicMotion(advance: () => boolean, settled: (error?: Error) => void) {
  const job = scheduleProjectSteps(advance, (error) => {
    window.removeEventListener('keydown', beforeInput, true);
    window.removeEventListener('pointerdown', beforeInput, true);
    settled(error);
  });
  function beforeInput(event: KeyboardEvent | PointerEvent) {
    if (event instanceof KeyboardEvent) {
      if (event.isComposing || event.keyCode === 229) return;
      if (event.key === 'Escape' && !event.defaultPrevented) {
        event.preventDefault();
        event.stopPropagation();
        job.cancel();
        return;
      }
    }
    flushSync(job.finish);
  }
  window.addEventListener('keydown', beforeInput, true);
  window.addEventListener('pointerdown', beforeInput, true);
  return job;
}
