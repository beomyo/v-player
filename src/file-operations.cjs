const fs = require('fs/promises');
const path = require('path');
const { execFile } = require('child_process');
const { promisify } = require('util');

const execFileAsync = promisify(execFile);

function resolveTarget(target) {
  if (typeof target !== 'string' || !target.trim()) return '';
  try {
    return /^file:/i.test(target) ? require('url').fileURLToPath(target) : path.resolve(target);
  } catch (_) {
    return '';
  }
}

function isPathInside(target, parent) {
  const value = path.resolve(target);
  const base = path.resolve(parent);
  return value !== base && value.toLowerCase().startsWith(`${base.toLowerCase()}${path.sep}`);
}

async function waitUntilGone(filePath, attempts = 25, delay = 100) {
  for (let index = 0; index < attempts; index += 1) {
    try {
      await fs.access(filePath);
    } catch (error) {
      if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') return true;
    }
    if (index + 1 < attempts) await new Promise(resolve => setTimeout(resolve, delay));
  }
  return false;
}

async function trashWithWindowsShell(filePath, directory) {
  if (process.platform !== 'win32') return false;
  const escaped = filePath.replace(/'/g, "''");
  const cancelOption = '[Microsoft.VisualBasic.FileIO.UICancelOption]::ThrowException';
  const action = directory
    ? `[Microsoft.VisualBasic.FileIO.FileSystem]::DeleteDirectory('${escaped}', [Microsoft.VisualBasic.FileIO.UIOption]::OnlyErrorDialogs, [Microsoft.VisualBasic.FileIO.RecycleOption]::SendToRecycleBin, ${cancelOption})`
    : `[Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile('${escaped}', [Microsoft.VisualBasic.FileIO.UIOption]::OnlyErrorDialogs, [Microsoft.VisualBasic.FileIO.RecycleOption]::SendToRecycleBin, ${cancelOption})`;
  try {
    await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Sta', '-Command', `$ErrorActionPreference='Stop'; Add-Type -AssemblyName Microsoft.VisualBasic; ${action}`], { windowsHide: true, timeout: 15000 });
    return true;
  } catch (_) {
    return false;
  }
}

async function moveDirectoryToTrash(target, loadedRoot) {
  const source = resolveTarget(target);
  const root = resolveTarget(loadedRoot);
  if (!source || !root || !isPathInside(source, root)) return false;

  let sourceStat;
  try { sourceStat = await fs.stat(source); } catch (_) { return false; }
  if (!sourceStat.isDirectory()) return false;

  const trashRoot = path.join(root, '_trash');
  if (isPathInside(source, trashRoot)) return false;
  await fs.mkdir(trashRoot, { recursive: true });
  const sourceName = path.basename(source);
  let destination = path.join(trashRoot, sourceName);
  for (let suffix = 2; ; suffix += 1) {
    try {
      await fs.access(destination);
      destination = path.join(trashRoot, `${sourceName} (${suffix})`);
    } catch (error) {
      if (error?.code === 'ENOENT') break;
      return false;
    }
  }

  try {
    await fs.rename(source, destination);
    return await waitUntilGone(source, 10, 50);
  } catch (_) {
    return false;
  }
}

async function trashFile(target, shell) {
  const filePath = resolveTarget(target);
  if (!filePath) return false;
  let stat;
  try { stat = await fs.stat(filePath); } catch (_) { return false; }
  if (stat.isDirectory() && path.resolve(filePath) === path.resolve(path.parse(filePath).root)) return false;

  if (stat.isDirectory()) {
    await trashWithWindowsShell(filePath, true);
    if (await waitUntilGone(filePath, 30, 100)) return true;
  }
  try { await shell.trashItem(filePath); } catch (_) {}
  if (await waitUntilGone(filePath, stat.isDirectory() ? 30 : 15, 100)) return true;
  if (!stat.isDirectory()) {
    await trashWithWindowsShell(filePath, false);
    if (await waitUntilGone(filePath, 15, 100)) return true;
  }
  if (stat.isDirectory()) {
    await trashWithWindowsShell(filePath, true);
    if (await waitUntilGone(filePath, 20, 100)) return true;
  }
  try { await shell.trashItem(filePath); } catch (_) {}
  return waitUntilGone(filePath, stat.isDirectory() ? 20 : 10, 100);
}

module.exports = { moveDirectoryToTrash, trashFile };
