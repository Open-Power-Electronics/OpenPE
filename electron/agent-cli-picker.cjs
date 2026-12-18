// Paths originate only in this main-process dialog. Neither a renderer nor a
// provider may supply a program, arguments or a working directory.
function registerAgentCliPicker({ ipcMain, dialog, authorize, getWindow, generation, service }) {
  let busy = false;
  ipcMain.handle('openpe:configure-agent-cli', async (event, id, action, ...extra) => {
    const origin = generation();
    const check = () => {
      authorize(event);
      if (origin !== generation()) throw new Error('The originating Settings window closed.');
    };
    check();
    if (extra.length || (action !== 'choose' && action !== 'automatic'))
      throw new Error('Invalid Agent CLI action.');
    const { name, command } = service.describeAgentCli(id);
    if (busy) throw new Error('Another CLI selection is in progress.');
    busy = true;
    try {
      let file = null;
      if (action === 'choose') {
        const windows = process.platform === 'win32';
        const extensions = id === 'antigravity' ? ['exe'] : ['exe', 'cmd'];
        const result = await dialog.showOpenDialog(getWindow(), {
          title: 'Choose a trusted ' + name + ' CLI (' + command + ')',
          buttonLabel: 'Verify and use CLI',
          properties: [
            'openFile',
            'dontAddToRecent',
            ...(process.platform === 'darwin' ? ['treatPackageAsDirectory'] : []),
          ],
          ...(windows && { filters: [{ name: name + ' CLI', extensions }] }),
        });
        check();
        if (result.canceled) return false;
        if (result.filePaths.length !== 1 || typeof result.filePaths[0] !== 'string')
          throw new Error('Choose one CLI file.');
        file = result.filePaths[0];
      }
      await service.configureAgentCli(id, file, check);
      return true;
    } finally {
      busy = false;
    }
  });
}
module.exports = { registerAgentCliPicker };
