const { app, BrowserWindow, dialog, ipcMain, Menu, shell } = require('electron');
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
const fs = require('fs/promises');
const path = require('path');
const { pathToFileURL } = require('url');
const { collectDirectVideos, collectVideos, isMediaFile } = require('./media-scanner.cjs');
const { moveDirectoryToTrash, trashFile } = require('./file-operations.cjs');

const workerFile = app.isPackaged ? path.join(process.resourcesPath, 'app.asar.unpacked', 'src', 'media-worker.cjs') : path.join(__dirname, 'media-worker.cjs');
const stateFile = () => path.join(app.getPath('userData'), 'last-folder.json');

function commonDirectory(paths) {
  const values = (Array.isArray(paths) ? paths : []).filter(Boolean).map(value => path.resolve(String(value)));
  if (!values.length) return '';
  let common = path.dirname(values[0]);
  for (const value of values.slice(1)) {
    const directory = path.dirname(value);
    while (common && directory.toLowerCase() !== common.toLowerCase() && !directory.toLowerCase().startsWith(`${common.toLowerCase()}${path.sep}`)) {
      const parent = path.dirname(common);
      if (parent === common) return '';
      common = parent;
    }
  }
  return common;
}

async function saveLastFolder(folder) {
  if (!folder) return;
  try {
    await fs.mkdir(path.dirname(stateFile()), { recursive: true });
    await fs.writeFile(stateFile(), JSON.stringify({ folder }), 'utf8');
  } catch (_) {}
}

async function loadLastFolder() {
  try {
    const state = JSON.parse(await fs.readFile(stateFile(), 'utf8'));
    if (!state?.folder || !(await fs.stat(state.folder)).isDirectory()) return { files: [], rootPath: '' };
    return { files: await collectVideos(state.folder, workerFile), rootPath: state.folder };
  } catch (_) { return { files: [], rootPath: '' }; }
}

function createWindow() {
  const win = new BrowserWindow({ width: 1440, height: 900, minWidth: 800, minHeight: 540, backgroundColor: '#0b0d10', autoHideMenuBar: true, webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false } });
  win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
}

app.whenReady().then(() => {
  Menu.setApplicationMenu(null);
  ipcMain.handle('select-folder', async () => {
    const picked = await dialog.showOpenDialog({ properties: ['openDirectory'] });
    if (picked.canceled || !picked.filePaths[0]) return { files: [], rootPath: '' };
    try {
      const rootPath = picked.filePaths[0];
      const files = await collectVideos(rootPath, workerFile);
      await saveLastFolder(rootPath);
      return { files, rootPath };
    } catch (error) { dialog.showErrorBox('读取文件夹失败', error.message); return { files: [], rootPath: '' }; }
  });
  ipcMain.handle('restore-folder', () => loadLastFolder());
  ipcMain.handle('remember-folder', async (_event, folder) => {
    if (typeof folder !== 'string' || !folder) return false;
    try {
      if (!(await fs.stat(folder)).isDirectory()) return false;
      await saveLastFolder(folder);
      return true;
    } catch (_) { return false; }
  });
  ipcMain.handle('clear-last-folder', async () => {
    try { await fs.rm(stateFile(), { force: true }); return true; } catch (_) { return false; }
  });
  // Video cards keep their existing recycle-bin behavior.
  ipcMain.handle('trash-file', (_event, target) => trashFile(target, shell));
  ipcMain.handle('move-directory-to-trash', (_event, target, loadedRoot) => moveDirectoryToTrash(target, loadedRoot));
  ipcMain.handle('read-dropped-paths', async (_event, paths, recursive) => {
    const targets = Array.isArray(paths) ? paths : [];
    const directoryTargets = [];
    const chunks = await Promise.all(targets.map(async target => {
      try {
        const stat = await fs.stat(target);
        if (stat.isDirectory()) {
          if (recursive) directoryTargets.push(target);
          return recursive ? collectVideos(target, workerFile) : collectDirectVideos(target);
        }
        if (!recursive && isMediaFile(target)) return [{ name: path.basename(target), type: '', relativePath: path.basename(target), src: pathToFileURL(target).href }];
      } catch (_) {}
      return [];
    }));
    const result = chunks.flat();
    const rootPath = recursive ? directoryTargets.length === 1 ? directoryTargets[0] : commonDirectory(directoryTargets.length ? directoryTargets : targets) : '';
    return { files: result, rootPath };
  });
  createWindow();
  app.on('activate', () => { if (!BrowserWindow.getAllWindows().length) createWindow(); });
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
