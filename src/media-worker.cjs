const { parentPort, workerData } = require('worker_threads');
const fs = require('fs/promises');
const path = require('path');
const { pathToFileURL } = require('url');
const { isMediaFile } = require('./media-types.cjs');

async function collectMedia(root) {
  const result = [];
  const queue = [{ dir: root, relative: path.basename(root) }];
  while (queue.length) {
    const batch = queue.splice(Math.max(0, queue.length - 16), 16);
    const scanned = await Promise.all(batch.map(async ({ dir, relative }) => {
      const entries = await fs.readdir(dir, { withFileTypes: true });
      const files = [];
      const directories = [];
      for (const entry of entries) {
        const absolute = path.join(dir, entry.name);
        const rel = path.join(relative, entry.name);
        if (entry.isDirectory()) {
          // _trash is an application-managed archive and is never part of a scan.
          if (path.resolve(dir) === path.resolve(root) && entry.name.toLowerCase() === '_trash') continue;
          directories.push({ dir: absolute, relative: rel });
        } else if (isMediaFile(entry.name)) {
          files.push({ name: entry.name, type: '', relativePath: rel.replace(/\\/g, '/'), directoryPath: dir, src: pathToFileURL(absolute).href });
        }
      }
      return { files, directories };
    }));
    for (const scan of scanned) {
      result.push(...scan.files);
      queue.push(...scan.directories);
    }
  }
  return result;
}

collectMedia(workerData.root)
  .then(files => parentPort.postMessage({ files, rootPath: workerData.root }))
  .catch(error => parentPort.postMessage({ error: error.message || String(error) }));
