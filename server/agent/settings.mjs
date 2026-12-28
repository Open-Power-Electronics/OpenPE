import path from 'node:path';
import { readFile } from 'node:fs/promises';
import {
  defaultAgentSettings,
  validateAgentSettings,
} from '../generated/agent-settings-format.mjs';

export function registerAgentSettings(app, dataDir, atomicWrite) {
  const file = path.join(dataDir, 'agent-settings-v1.json');
  let pending = Promise.resolve();
  let notifications = false;
  app.get('/api/agent-settings', async (_req, res) => {
    const read = pending.then(() => readFile(file, 'utf8'));
    pending = read.then(
      () => {},
      () => {},
    );
    try {
      const saved = validateAgentSettings(JSON.parse(await read));
      notifications = saved.turnNotifications === true;
      res.json(saved);
    } catch (error) {
      notifications = false;
      if (error.code === 'ENOENT') res.json(defaultAgentSettings);
      else
        res
          .status(500)
          .json({ error: 'Could not load Agent settings. The saved file was preserved.' });
    }
  });
  app.post('/api/agent-settings', async (req, res) => {
    let settings;
    try {
      settings = validateAgentSettings(req.body);
    } catch (error) {
      return res.status(400).json({ error: error.message });
    }
    const write = pending.then(() => atomicWrite(file, JSON.stringify(settings)));
    pending = write.catch(() => {});
    try {
      await write;
      notifications = settings.turnNotifications === true;
      res.json(settings);
    } catch {
      res.status(500).json({ error: 'Could not save Agent settings. Try again.' });
    }
  });
  return () => notifications;
}
