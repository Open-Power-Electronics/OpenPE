import { _electron as electron } from 'playwright';
import path from 'node:path';

// Explicit test-display compatibility; never enabled by the application.
export function electronTestLaunch() {
  const executablePath = process.env.OPENPE_EXECUTABLE;
  const args = executablePath ? [] : ['.'];
  if (process.platform === 'linux' && process.env.OPENPE_E2E_MESA === '1')
    args.unshift('--ignore-gpu-blocklist');
  return { ...(executablePath ? { executablePath } : {}), args };
}

export function launchDesktopTest(profile) {
  if (!path.isAbsolute(profile)) throw new Error('Expected an isolated desktop test profile.');
  return electron.launch({
    ...electronTestLaunch(),
    env: { ...process.env, OPENPE_TEST: '1', OPENPE_DATA_DIR: profile, OPENPE_DEV_URL: '' },
  });
}

// Hidden Chromium windows can stall animation-frame checks. Keep the existing
// desktop focus where supported, and activate the test window on Linux.
export async function desktopTestPage(application) {
  const page = await application.firstWindow();
  await application.evaluate(({ BrowserWindow }) => {
    const window = BrowserWindow.getAllWindows()[0];
    if (process.platform === 'linux') {
      window.show();
      window.focus();
    } else window.showInactive();
  });
  return page;
}
