const { contextBridge, ipcRenderer, webUtils } = require('electron');
contextBridge.exposeInMainWorld('desktop', {
  selectFolder: () => ipcRenderer.invoke('select-folder'),
  restoreFolder: () => ipcRenderer.invoke('restore-folder'),
  rememberFolder: folder => ipcRenderer.invoke('remember-folder', folder),
  clearLastFolder: () => ipcRenderer.invoke('clear-last-folder'),
  trashFile: target => ipcRenderer.invoke('trash-file', target),
  moveDirectoryToTrash: (target, loadedRoot) => ipcRenderer.invoke('move-directory-to-trash', target, loadedRoot),
  readDroppedPaths: (paths, recursive) => ipcRenderer.invoke('read-dropped-paths', paths, recursive),
  filePath: file => { try { return webUtils.getPathForFile(file); } catch (_) { return ''; } }
});
