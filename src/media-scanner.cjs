const fs = require('fs/promises');
const path = require('path');
const { pathToFileURL } = require('url');
const { Worker } = require('worker_threads');
const { isMediaFile } = require('./media-types.cjs');

function collectVideos(root, workerFile) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(workerFile, { workerData: { root } });
    const finish = () => worker.terminate().catch(() => {});
    worker.once('message', message => { finish(); message?.error ? reject(new Error(message.error)) : resolve(message?.files || []); });
    worker.once('error', error => { finish(); reject(error); });
    worker.once('exit', code => { if (code && code !== 0) reject(new Error(`媒体扫描线程退出（${code}）`)); });
  });
}

async function collectDirectVideos(root) {
  const result = [];
  const entries = await fs.readdir(root, { withFileTypes: true });
  for (const entry of entries) {
    if (!entry.isFile() || !isMediaFile(entry.name)) continue;
    const absolute = path.join(root, entry.name);
    result.push({ name: entry.name, type: '', relativePath: `${path.basename(root)}/${entry.name}`.replace(/\\/g, '/'), directoryPath: root, src: pathToFileURL(absolute).href });
  }
  return result;
}

module.exports = { collectDirectVideos, collectVideos, isMediaFile };
