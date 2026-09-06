import './styles.css';
import './loading.css';

const sidebar = document.querySelector('#sidebar');
const tree = document.querySelector('#tree');
const wall = document.querySelector('#wall');
const empty = document.querySelector('#emptyState');
const input = document.querySelector('#folderInput');
const count = document.querySelector('#countLabel');
const toast = document.querySelector('#toast');
const muteButton = document.querySelector('#muteAllButton');
const pauseAllButton = document.querySelector('#pauseAllButton');
const globalActions = document.querySelector('#globalActions');
const treeLoading = document.querySelector('#treeLoading');
const treeContextMenu = document.querySelector('#treeContextMenu');
const closeFolderContextButton = document.querySelector('#closeFolderContextButton');
const deleteFolderButton = document.querySelector('#deleteFolderButton');
const sizeRange = document.querySelector('#sizeRange');
const sizeValue = document.querySelector('#sizeValue');
const columnInput = document.querySelector('#columnInput');
const modeButtons = [...document.querySelectorAll('[data-load-mode]')];
const zoomViewer = document.querySelector('#zoomViewer');
const zoomContent = document.querySelector('#zoomContent');

const exts = new Set('mp4 m4v webm ogv ogg mov avi mkv mpeg mpg mpe 3gp 3g2 ts mts m2ts wmv flv f4v asf vob'.split(' '));
const imageExts = new Set('jpg jpeg png gif webp bmp avif tif tiff'.split(' '));
let folders = new Map();
let children = new Map();
let cards = [];
let muted = false;
let allPaused = false;
let activeDir = '';
let loadMode = 'video';
let folderRootPath = '';
let contextFolder = '';
// Logical tree paths are display values.  Keep a physical path for every
// node whenever the desktop scanner provides one, so deleting a folder does
// not depend on guessing which dropped root it belongs to.
let folderPathByDirectory = new Map();
let contextFolderIsRoot = false;
const columnStorageKey = 'video-wall-column-count';
let wallVersion = 0;
let treeVersion = 0;
let zoomState = null;
let suppressClickUntil = 0;
let activeTreeButton = null;

const nextFrame = () => new Promise(resolve => requestAnimationFrame(resolve));
const pathOf = file => String(file?.relativePath || file?.webkitRelativePath || file?.name || '').replace(/\\/g, '/').replace(/^\/+/, '');
function normalizePhysicalDirectory(value) {
  const text = String(value || '');
  // Do not collapse a drive root (R:\\) to R:.  On Windows those two forms
  // have different path-resolution semantics and the latter can otherwise
  // be mistaken for a relative drive path.
  if (/^[A-Za-z]:[\\/]*$/.test(text)) return `${text.slice(0, 2)}\\`;
  return text.replace(/[\\/]+$/, '');
}
function physicalDirectoryOf(file) {
  if (file?.directoryPath) return normalizePhysicalDirectory(file.directoryPath);
  let filePath = '';
  try { filePath = window.desktop?.filePath?.(file) || file?.path || ''; } catch (_) {}
  return normalizePhysicalDirectory(String(filePath || '').replace(/[\\/][^\\/]+$/, ''));
}
const extensionOf = file => String(file?.name || '').split('.').pop().toLowerCase();
const isVideo = file => file && (String(file.type || '').startsWith('video/') || exts.has(extensionOf(file)));
const isImage = file => file && (String(file.type || '').startsWith('image/') || imageExts.has(extensionOf(file)));
const isMedia = file => isVideo(file) || isImage(file);
const matchesMode = file => loadMode === 'all' ? isMedia(file) : loadMode === 'image' ? isImage(file) : isVideo(file);

function setTreeLoading(loading, message = '正在加载目录…') {
  if (!treeLoading) return;
  treeLoading.textContent = message;
  treeLoading.hidden = !loading;
  sidebar.classList.toggle('is-loading', loading);
}

function notify(message) {
  toast.textContent = message;
  toast.classList.add('show');
  clearTimeout(notify.timer);
  notify.timer = setTimeout(() => toast.classList.remove('show'), 2400);
}

function releaseMedia(item) {
  if (item.video) {
    item.video.pause();
    item.video.removeAttribute('src');
    item.video.load();
  } else if (item.media) {
    item.media.removeAttribute('src');
  }
  setMediaLoading(item, false);
}
const waitForMediaRelease = (delay = 80) => new Promise(resolve => setTimeout(resolve, delay));

function clearWall() {
  wallVersion += 1;
  cards.forEach(item => {
    observer.unobserve(item.card);
    releaseMedia(item);
    if (item.url?.startsWith('blob:')) URL.revokeObjectURL(item.url);
  });
  cards = [];
  wall.replaceChildren();
  empty.style.display = 'grid';
  count.textContent = '';
}

function updatePauseAllButton() {
  if (!pauseAllButton) return;
  pauseAllButton.textContent = allPaused ? '▶' : '⏸';
  pauseAllButton.title = allPaused ? '全部播放' : '全部暂停';
  pauseAllButton.setAttribute('aria-label', pauseAllButton.title);
}

function isVisible(item) {
  const box = item.card.getBoundingClientRect();
  return box.bottom > 0 && box.top < window.innerHeight;
}

function playVisibleVideo(item, knownVisible = false) {
  if (!item?.video || allPaused || (!knownVisible && !isVisible(item))) return;
  ensureSource(item);
  applyMuteState(item);
  if (item.video.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA) {
    item.video.play().catch(() => {});
    return;
  }
  if (item.playPending) return;
  item.playPending = true;
  item.video.addEventListener('canplay', () => {
    item.playPending = false;
    if (!allPaused && isVisible(item)) item.video.play().catch(() => {});
  }, { once: true });
}

function playVisibleVideos() {
  if (allPaused) return;
  const viewportHeight = window.innerHeight;
  cards.forEach(item => {
    if (!item.video) return;
    const box = item.card.getBoundingClientRect();
    if (box.bottom <= 0 || box.top >= viewportHeight) {
      item.video.pause();
      return;
    }
    playVisibleVideo(item);
  });
}

function pauseAllVideos() {
  cards.forEach(item => item.video?.pause());
}

document.addEventListener('visibilitychange', () => {
  if (document.hidden) pauseAllVideos();
  else if (!allPaused) playVisibleVideos();
});

async function closeFolder() {
  activeDir = '';
  folderRootPath = '';
  contextFolder = '';
  treeContextMenu?.setAttribute('hidden', '');
  treeVersion += 1;
  folders = new Map();
  children = new Map();
  folderPathByDirectory = new Map();
  activeTreeButton = null;
  tree.replaceChildren();
  clearWall();
  if (window.desktop?.clearLastFolder) await window.desktop.clearLastFolder();
}

async function renderTree(roots) {
  const version = ++treeVersion;
  tree.replaceChildren();
  const queue = [...roots].reverse().map(dir => ({ dir, depth: 0, parent: tree }));
  let rendered = 0;

  return new Promise(resolve => {
    const renderChunk = () => {
      if (version !== treeVersion) return resolve();
      const parentFragments = new Map();
      let chunkCount = 0;
      while (queue.length && chunkCount < 250) {
        const { dir, depth, parent } = queue.pop();
        const wrap = document.createElement('div');
        const row = document.createElement('div');
        const toggle = document.createElement('button');
        const button = document.createElement('button');
        const sub = document.createElement('div');
        const kids = [...(children.get(dir) || [])];

        row.className = 'tree-row';
        sub.className = 'tree-children';
        toggle.className = 'tree-toggle';
        toggle.type = 'button';
        toggle.textContent = kids.length ? '▾' : '·';
        toggle.disabled = !kids.length;
        button.className = 'tree-item';
        button.type = 'button';
        button.dataset.dir = dir;
        button.textContent = dir.split('/').pop();
        row.style.paddingLeft = `${8 + depth * 14}px`;
        row.append(toggle, button);
        wrap.append(row, sub);
        if (!parentFragments.has(parent)) parentFragments.set(parent, document.createDocumentFragment());
        parentFragments.get(parent).append(wrap);

        for (let i = kids.length - 1; i >= 0; i -= 1) queue.push({ dir: kids[i], depth: depth + 1, parent: sub });
        rendered += 1;
        chunkCount += 1;
      }
      parentFragments.forEach((fragment, parent) => parent.append(fragment));
      if (queue.length) requestAnimationFrame(renderChunk);
      else resolve(rendered);
    };
    renderChunk();
  });
}

async function buildTree(files) {
  setTreeLoading(true);
  folders = new Map();
  children = new Map();
  folderPathByDirectory = new Map();
  let processed = 0;
  try {
    for (const file of files.filter(isMedia)) {
      const parts = pathOf(file).split('/').filter(Boolean);
      if (parts.length < 2) parts.unshift('视频');
      parts.pop();
      const dir = parts.join('/') || '视频';
      if (!folders.has(dir)) folders.set(dir, []);
      folders.get(dir).push(file);

      // directoryPath is supplied by the Electron scanner and is the
      // authoritative physical location of this file's containing folder.
      // Walk back through the logical path to associate all of its ancestor
      // nodes with their real directories as well.
      let physicalDir = physicalDirectoryOf(file);
      for (let index = parts.length; physicalDir && index > 0; index -= 1) {
        const key = parts.slice(0, index).join('/');
        if (!folderPathByDirectory.has(key)) folderPathByDirectory.set(key, physicalDir);
        physicalDir = physicalDir.replace(/[\\/][^\\/]+$/, '');
      }
      for (let i = 1; i <= parts.length; i += 1) {
        const key = parts.slice(0, i).join('/');
        if (!folders.has(key)) folders.set(key, []);
        const parent = key.slice(0, key.lastIndexOf('/'));
        if (!children.has(parent)) children.set(parent, new Set());
        children.get(parent).add(key);
      }
      processed += 1;
      if (processed % 1000 === 0) {
        setTreeLoading(true, `正在整理目录… ${processed.toLocaleString()} 个文件`);
        await nextFrame();
      }
    }
    setTreeLoading(true, `正在生成目录… ${folders.size.toLocaleString()} 个文件夹`);
    const roots = [...(children.get('') || [])];
    if (!roots.length) roots.push(...[...folders.keys()].filter(key => !key.includes('/')));
    await renderTree(roots);
    return roots;
  } finally {
    setTreeLoading(false);
  }
}

function selectDirectory(dir, button) {
  activeDir = dir;
  allPaused = false;
  updatePauseAllButton();
  updateWallSize();
  if (activeTreeButton) activeTreeButton.classList.remove('active');
  activeTreeButton = button || [...tree.querySelectorAll('.tree-item')].find(item => item.dataset.dir === dir) || null;
  activeTreeButton?.classList.add('active');
  addVideos(filesForDirectory(dir), true);
}

function filesForDirectory(dir) {
  return folders.get(dir) || [];
}

function directoryTreeOrder() {
  // The rendered tree is the source of truth for user-visible order. It also
  // handles multiple roots and the exact order produced by incremental DOM
  // rendering better than Map insertion order.
  return [...tree.querySelectorAll('.tree-item')].map(item => item.dataset.dir).filter(Boolean);
}

tree.addEventListener('click', event => {
  const toggle = event.target.closest('.tree-toggle');
  if (toggle && !toggle.disabled) {
    const sub = toggle.closest('.tree-row')?.nextElementSibling;
    if (sub) {
      sub.hidden = !sub.hidden;
      toggle.textContent = sub.hidden ? '▸' : '▾';
    }
    return;
  }
  const button = event.target.closest('.tree-item');
  if (button) selectDirectory(button.dataset.dir, button);
});

function folderPathForDirectory(dir) {
  if (!dir) return '';
  const mapped = folderPathByDirectory.get(dir);
  if (mapped) return mapped;
  if (!folderRootPath) return '';
  const rootCandidates = children.get('') || new Set();
  // Prefer the actual selected folder name. The first tree child is not
  // stable when multiple dropped folders are scanned in parallel.
  const rootName = String(folderRootPath).replace(/[\\/]+$/, '').split(/[\\/]/).pop() || '';
  const exactRoot = [...rootCandidates].find(candidate => candidate.toLowerCase() === rootName.toLowerCase());
  const root = exactRoot || '';
  // With multiple dropped directories folderRootPath is their common parent,
  // not one of the visible roots.  In that case keep the logical root segment
  // when constructing the physical path.
  const relative = root && (dir === root || dir.startsWith(`${root}/`)) ? dir.slice(root.length).replace(/^\/+/, '') : dir;
  const base = String(folderRootPath).replace(/[\\/]+$/, '');
  return relative ? `${base}/${relative}` : base;
}

function isWithinLoadedRoot(target) {
  const root = String(folderRootPath || '').replace(/[\\/]+$/, '').toLowerCase();
  const value = String(target || '').replace(/[\\/]+$/, '').toLowerCase();
  if (!root || !value) return false;
  return value === root || value.startsWith(`${root}/`) || value.startsWith(`${root}\\`);
}

function hideTreeContextMenu() {
  if (treeContextMenu) treeContextMenu.hidden = true;
  contextFolder = '';
  contextFolderIsRoot = false;
}

tree.addEventListener('contextmenu', event => {
  const button = event.target.closest('.tree-item');
  if (!button || !folderPathForDirectory(button.dataset.dir)) return;
  event.preventDefault();
  contextFolder = button.dataset.dir;
  contextFolderIsRoot = !contextFolder.includes('/');
  closeFolderContextButton.hidden = !contextFolderIsRoot;
  deleteFolderButton.hidden = contextFolderIsRoot;
  treeContextMenu.hidden = false;
  treeContextMenu.style.left = `${Math.min(event.clientX, window.innerWidth - treeContextMenu.offsetWidth - 8)}px`;
  treeContextMenu.style.top = `${Math.min(event.clientY, window.innerHeight - treeContextMenu.offsetHeight - 8)}px`;
});
document.addEventListener('pointerdown', event => {
  if (treeContextMenu?.hidden || treeContextMenu.contains(event.target)) return;
  hideTreeContextMenu();
});

async function deleteDirectory(dir) {
  const target = folderPathForDirectory(dir);
  hideTreeContextMenu();
  if (!target || !window.desktop?.moveDirectoryToTrash) return;
  const roots = children.get('') || new Set();
  const rootName = String(folderRootPath).replace(/[\\/]+$/, '').split(/[\\/]/).pop() || '';
  const loadedRoot = [...roots].find(candidate => candidate.toLowerCase() === rootName.toLowerCase()) || '';
  // Never allow a one-root session to remove its entire loaded root from the
  // tree menu.  A mistaken click there can otherwise move a very large data
  // set at once; users can still remove individual subfolders.
  if (dir === loadedRoot && roots.size === 1) {
    notify('为避免误删，不能从目录树删除当前根目录');
    return;
  }
  if (!isWithinLoadedRoot(target)) {
    notify('删除已取消：目标文件夹不在当前已打开目录内');
    return;
  }
  const treeOrder = directoryTreeOrder();
  const deletedIndex = treeOrder.indexOf(dir);
  const deletedPrefix = `${dir}/`;
  const deletedEnd = deletedIndex < 0 ? deletedIndex : treeOrder.findIndex((candidate, index) => index > deletedIndex && !candidate.startsWith(deletedPrefix));
  const nextTreeDirectories = deletedIndex < 0
    ? []
    : treeOrder.slice(deletedEnd < 0 ? treeOrder.length : deletedEnd).concat(treeOrder.slice(0, deletedIndex).reverse());
  const previousDir = activeDir;
  // Release any open media handles before asking Windows to move the folder.
  clearWall();
  // Directory moves need a little more time than an individual card: several
  // decoder pipelines may be releasing their file handles simultaneously.
  await waitForMediaRelease(300);
  const moved = await window.desktop.moveDirectoryToTrash(target, folderRootPath).catch(() => false);
  if (!moved) {
    // Keep the in-memory tree usable if Windows refused the move, and tell
    // the user why the tree did not change (usually a file still being held
    // open by another application).
    notify('删除文件夹失败，请关闭占用该文件夹的程序后重试');
    if (previousDir && folders.has(previousDir)) selectDirectory(previousDir);
    return;
  }
  // Only close the loaded folder when the selected node is the one physical
  // root being displayed.  For multiple dropped roots, deleting one root
  // should leave the other roots in the tree.
  if (dir === loadedRoot && roots.size === 1) {
    await closeFolder();
    return;
  }
  const prefix = deletedPrefix;
  const remaining = [];
  folders.forEach((entries, key) => {
    if (key !== dir && !key.startsWith(prefix)) remaining.push(...entries);
  });
  if (activeDir === dir || activeDir.startsWith(prefix)) activeDir = '';
  await buildTree(remaining);
  // Follow the directory tree order rather than the media insertion order.
  // This opens the next sibling (or the previous one when at the end).
  const next = nextTreeDirectories.find(directory => folders.get(directory)?.some(matchesMode));
  if (next) selectDirectory(next);
  else {
    // Keep the loaded session and sidebar alive even when the deleted folder
    // was the last folder containing displayable media.
    activeDir = '';
    clearWall();
  }
}

closeFolderContextButton?.addEventListener('click', async () => {
  hideTreeContextMenu();
  await closeFolder();
});
deleteFolderButton?.addEventListener('click', () => {
  if (contextFolder) deleteDirectory(contextFolder);
});

function ensureSource(item) {
  const alreadyReady = item.image
    ? item.media.complete && item.media.naturalWidth > 0
    : item.media.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA;
  if (alreadyReady) {
    setMediaLoading(item, false);
    return;
  }
  setMediaLoading(item, true);
  if (!item.url) item.url = URL.createObjectURL(item.file);
  if (item.media.src !== item.url) {
    item.media.src = item.url;
    if (item.video) item.video.load();
  }
  if (item.image && item.media.decode) {
    item.media.decode().then(() => setMediaLoading(item, false)).catch(() => {});
  }
}

function setMediaLoading(item, loading) {
  if (!item?.card) return;
  item.loading = loading;
  item.card.classList.toggle('media-loading', loading);
}

function updateMuteButton(item) {
  const isMuted = muted ? !item.globalOverride : item.muted;
  item.muteButton.textContent = isMuted ? '🔇' : '🔊';
  item.muteButton.title = isMuted ? '取消该视频静音' : '该视频静音';
}

function applyMuteState(item) {
  if (item.video) item.video.muted = muted ? !item.globalOverride : item.muted;
  updateMuteButton(item);
}

function formatTime(value) {
  if (!Number.isFinite(value) || value < 0) return '0:00';
  const seconds = Math.floor(value);
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const rest = String(seconds % 60).padStart(2, '0');
  return hours ? `${hours}:${String(minutes).padStart(2, '0')}:${rest}` : `${minutes}:${rest}`;
}

function createCard(file) {
  const card = document.createElement('article');
  const image = isImage(file);
  const media = image ? document.createElement('img') : document.createElement('video');
  const video = image ? null : media;
  const close = document.createElement('button');
  const meta = document.createElement('div');
  const controls = document.createElement('div');
  const progress = document.createElement('input');
  const perMute = document.createElement('button');
  const time = document.createElement('span');
  const name = document.createElement('div');
  const item = { file, card, media, video, url: file.src || '', muted: false, globalOverride: false, volume: 1, muteButton: perMute, image, loading: true, playPending: false };

  card.className = 'video-card';
  if (image) card.classList.add('image-card');
  card.tabIndex = 0;
  if (image) {
    media.alt = file.name || '图片';
    media.loading = 'lazy';
    media.decoding = 'async';
  } else {
    video.loop = true;
    video.muted = false;
    video.autoplay = true;
    video.volume = 1;
    video.playsInline = true;
    // Load metadata ahead of the viewport so duration and the first play
    // request do not start from a completely cold media element.
    video.preload = 'metadata';
    video.setAttribute('aria-label', file.name || '视频');
  }
  close.className = 'close-button';
  close.type = 'button';
  close.textContent = '×';
  close.title = '移除媒体';
  meta.className = 'video-meta';
  controls.className = 'video-controls';
  progress.className = 'progress';
  progress.type = 'range';
  progress.min = '0';
  progress.max = '1000';
  progress.value = '0';
  progress.setAttribute('aria-label', '播放进度');
  time.className = 'video-time';
  time.textContent = '0:00 / 0:00';
  perMute.className = 'mute-button';
  perMute.type = 'button';
  perMute.setAttribute('aria-label', '该视频静音');
  name.className = 'video-name';
  name.textContent = file.name;
  card.classList.add('media-loading');
  updateMuteButton(item);

  if (image) controls.hidden = true;
  controls.append(progress, time, perMute);
  meta.append(controls, name);
  card.append(media, close, meta);

  media.addEventListener('loadstart', () => setMediaLoading(item, true));
  media.addEventListener('loadeddata', () => setMediaLoading(item, false));
  media.addEventListener('canplay', () => setMediaLoading(item, false));
  media.addEventListener('playing', () => setMediaLoading(item, false));
  media.addEventListener('load', () => setMediaLoading(item, false));
  media.addEventListener('error', () => setMediaLoading(item, false));

  close.onclick = event => {
    event.stopPropagation();
    releaseMedia(item);
    const target = window.desktop?.filePath?.(item.file) || item.file?.path || item.file?.src || '';
    if (target && window.desktop?.trashFile) setTimeout(() => window.desktop.trashFile(target).catch(() => {}), 60);
    observer.unobserve(card);
    if (item.url?.startsWith('blob:')) URL.revokeObjectURL(item.url);
    card.remove();
    cards = cards.filter(existing => existing !== item);
    update();
  };
  perMute.onclick = event => {
    event.stopPropagation();
    if (muted) item.globalOverride = !item.globalOverride;
    else item.muted = !item.muted;
    applyMuteState(item);
  };
  controls.onclick = event => event.stopPropagation();
  card.onclick = () => {
    if (performance.now() < suppressClickUntil) return;
    ensureSource(item);
    if (!video) return;
    if (video.paused) {
      applyMuteState(item);
      video.play().catch(() => setMediaLoading(item, false));
    }
    else video.pause();
  };
  progress.oninput = () => {
    if (video?.duration && Number.isFinite(video.duration)) {
      video.currentTime = video.duration * Number(progress.value) / 1000;
    }
  };
  progress.onpointerdown = event => event.stopPropagation();
  if (video) {
    let timeUpdateFrame = 0;
    const updateTime = () => {
      if (timeUpdateFrame) return;
      timeUpdateFrame = requestAnimationFrame(() => {
        timeUpdateFrame = 0;
        if (video.duration) progress.value = String(Math.round(video.currentTime / video.duration * 1000));
        time.textContent = `${formatTime(video.currentTime)} / ${formatTime(video.duration)}`;
      });
    };
    video.ontimeupdate = updateTime;
    video.onloadedmetadata = updateTime;
    video.ondurationchange = updateTime;
  } else {
    time.hidden = true;
  }
  card._videoItem = item;
  observer.observe(card);
  // Images are lightweight and should not depend on an IntersectionObserver
  // callback after the masonry layout has settled. Videos remain lazy-loaded
  // and are started only while visible.
  if (image) ensureSource(item);
  let pressTimer = 0;
  let pressStart = null;
  card.addEventListener('pointerdown', event => {
    if (event.button !== 0 || event.target !== media) return;
    pressStart = { x: event.clientX, y: event.clientY };
    clearTimeout(pressTimer);
    pressTimer = window.setTimeout(() => {
      ensureSource(item);
      openZoom(item, event.clientX, event.clientY, event.pointerId);
    }, 280);
  });
  card.addEventListener('pointermove', event => {
    if (!pressStart || zoomState) return;
    if (Math.hypot(event.clientX - pressStart.x, event.clientY - pressStart.y) > 8) {
      clearTimeout(pressTimer);
      pressStart = null;
    }
  });
  card.addEventListener('pointerup', () => { clearTimeout(pressTimer); pressStart = null; });
  card.addEventListener('pointercancel', () => { clearTimeout(pressTimer); pressStart = null; });
  return { card, item };
}

function openZoom(item, clientX, clientY, pointerId) {
  if (!zoomViewer || !zoomContent) return;
  zoomContent.replaceChildren();
  const preview = item.image ? document.createElement('img') : document.createElement('video');
  const startTime = item.image ? 0 : item.media.currentTime;
  preview.className = 'zoom-media';
  preview.src = item.media.currentSrc || item.media.src || item.url;
  if (item.image) {
    preview.alt = item.file.name || '图片预览';
  } else {
    preview.muted = true;
    preview.loop = true;
    preview.playsInline = true;
  }
  zoomContent.append(preview);
  zoomContent.scrollTop = 0;
  zoomViewer.hidden = false;
  suppressClickUntil = performance.now() + 500;
  zoomState = { item, preview, pointerId, clientX, clientY };
  const updateAfterLoad = () => {
    if (!zoomState) return;
    if (!item.image && preview.videoWidth && preview.videoHeight) preview.style.aspectRatio = `${preview.videoWidth}/${preview.videoHeight}`;
    updateZoomPan(zoomState.clientX, zoomState.clientY);
  };
  if (item.image) preview.addEventListener('load', updateAfterLoad, { once: true });
  else preview.addEventListener('loadedmetadata', () => {
    if (Number.isFinite(startTime) && startTime > 0) {
      const duration = Number.isFinite(preview.duration) ? preview.duration : startTime;
      preview.currentTime = Math.min(startTime, duration);
    }
    updateAfterLoad();
    preview.play().catch(() => {});
  }, { once: true });
  updateZoomPan(clientX, clientY);
}

function updateZoomPan(clientX, clientY) {
  if (!zoomState) return;
  zoomState.clientX = clientX;
  zoomState.clientY = clientY;
  if (zoomState.panFrame) return;
  zoomState.panFrame = requestAnimationFrame(() => {
    zoomState.panFrame = 0;
    if (!zoomState) return;
    const maxScroll = Math.max(0, zoomContent.scrollHeight - zoomContent.clientHeight);
    const verticalPosition = Math.max(0, Math.min(1, zoomState.clientY / Math.max(1, window.innerHeight)));
    // The pointer maps to the same vertical position in the long image.
    zoomContent.scrollTop = maxScroll * verticalPosition;
  });
}

function closeZoom() {
  if (!zoomState) return;
  if (zoomState.panFrame) cancelAnimationFrame(zoomState.panFrame);
  zoomState.preview.pause?.();
  zoomViewer.hidden = true;
  zoomContent.replaceChildren();
  zoomState = null;
}

zoomViewer?.addEventListener('wheel', event => { if (zoomState) event.preventDefault(); }, { passive: false });
zoomViewer?.addEventListener('pointermove', event => { if (zoomState) updateZoomPan(event.clientX, event.clientY); });
zoomViewer?.addEventListener('pointerdown', event => event.preventDefault());
window.addEventListener('pointerup', () => closeZoom());
window.addEventListener('pointercancel', () => closeZoom());
window.addEventListener('keydown', event => { if (event.key === 'Escape') closeZoom(); });

async function addVideos(files, replace) {
  if (replace) clearWall();
  const valid = files
    .filter(matchesMode)
    .sort((left, right) => String(left.name || '').localeCompare(String(right.name || ''), undefined, { numeric: true, sensitivity: 'base' }));
  if (!valid.length) {
    if (replace) notify('当前文件夹及其子目录中没有可显示的媒体');
    return;
  }
  const version = wallVersion;
  empty.style.display = 'none';
  // Use one independent stack per column. Item n is assigned to n % columns,
  // while rows are still appended in batches so loading order stays stable.
  const columns = getColumnCount();
  const columnStacks = Array.from({ length: columns }, () => {
    const stack = document.createElement('div');
    stack.className = 'wall-column';
    wall.append(stack);
    return stack;
  });
  const rowsPerFrame = 4;
  for (let offset = 0; offset < valid.length; offset += columns * rowsPerFrame) {
    if (version !== wallVersion) return;
    const batch = valid.slice(offset, offset + columns * rowsPerFrame);
    const fragments = Array.from({ length: columns }, () => document.createDocumentFragment());
    for (let index = 0; index < batch.length; index += 1) {
      const file = batch[index];
      const { card, item } = createCard(file);
      cards.push(item);
      fragments[(offset + index) % columns].append(card);
    }
    fragments.forEach((fragment, index) => columnStacks[index].append(fragment));
    update();
    if (offset + batch.length < valid.length) await nextFrame();
  }
  update();
}

function update() {
  count.textContent = cards.length ? `${cards.length} 个媒体` : '';
  if (!cards.length) empty.style.display = 'grid';
}

const observer = new IntersectionObserver(entries => {
  for (const entry of entries) {
    const item = entry.target._videoItem;
    if (!item) continue;
    if (entry.isIntersecting) {
      if (item.image) item.media.fetchPriority = 'high';
      if (item.video && !allPaused) {
        playVisibleVideo(item, true);
      }
    } else if (item.video) {
      item.video.pause();
    }
  }
}, { rootMargin: '0px' });

async function entriesToFiles(entries, recursive) {
  const out = [];
  let seen = 0;
  async function visitMany(items, prefix) {
    for (let offset = 0; offset < items.length; offset += 100) {
      const batch = items.slice(offset, offset + 100);
      await Promise.all(batch.map(child => visit(child, prefix)));
      if (offset + 100 < items.length) await nextFrame();
    }
  }
  async function visit(entry, prefix = '') {
    if (entry.isFile) {
      const file = await new Promise(resolve => entry.file(resolve, () => resolve(null)));
      if (file) {
        try { Object.defineProperty(file, 'relativePath', { value: prefix + entry.name, configurable: true }); } catch (_) {}
        out.push(file);
      }
      seen += 1;
      if (seen % 200 === 0) await nextFrame();
      return;
    }
    if (!entry.isDirectory) return;
    const reader = entry.createReader();
    const entriesInDirectory = [];
    while (true) {
      const batch = await new Promise(resolve => reader.readEntries(resolve, () => resolve([])));
      if (!batch.length) break;
      entriesInDirectory.push(...batch);
    }
    const childPrefix = prefix + entry.name + '/';
    await visitMany(recursive ? entriesInDirectory : entriesInDirectory.filter(child => child.isFile), childPrefix);
  }
  await visitMany(entries, '');
  return out;
}

function commonDirectory(paths) {
  const values = paths.filter(Boolean).map(value => String(value).replace(/\\/g, '/'));
  if (!values.length) return '';
  const directories = values.map(value => value.toLowerCase().endsWith('/') ? value : value.slice(0, value.lastIndexOf('/')));
  const first = directories[0].split('/');
  let length = first.length;
  for (const directory of directories.slice(1)) {
    const parts = directory.split('/');
    length = Math.min(length, parts.length);
    for (let i = 0; i < length; i += 1) if (first[i].toLowerCase() !== parts[i].toLowerCase()) { length = i; break; }
  }
  return first.slice(0, length).join('/');
}

async function dropped(event, recursive) {
  const raw = [...event.dataTransfer.files];
  const rawPaths = raw.map(file => window.desktop?.filePath?.(file) || file.path).filter(Boolean);
  if (rawPaths.length && window.desktop?.readDroppedPaths) {
    const result = await window.desktop.readDroppedPaths(rawPaths, recursive);
    if (result?.files?.length || !event.dataTransfer.items.length) return result || { files: [], rootPath: '' };
  }
  const entries = [...event.dataTransfer.items].map(item => item.webkitGetAsEntry?.()).filter(Boolean);
  if (entries.length) {
    const files = await entriesToFiles(entries, recursive);
    if (files.length) return { files, rootPath: recursive ? commonDirectory(rawPaths) : '' };
  }
  return { files: raw, rootPath: recursive ? commonDirectory(rawPaths) : '' };
}

function dropOn(element, handler) {
  element.addEventListener('dragover', event => { event.preventDefault(); element.classList.add('drop-active'); });
  element.addEventListener('dragleave', event => { if (!element.contains(event.relatedTarget)) element.classList.remove('drop-active'); });
  element.addEventListener('drop', async event => {
    event.preventDefault();
    event.stopPropagation();
    element.classList.remove('drop-active');
    await handler(event);
  });
}

async function openFolderResult(result, autoOpen = true) {
  const files = Array.isArray(result) ? result : result?.files || [];
  const media = files.filter(isMedia);
  if (!media.length) return false;
  folderRootPath = result?.rootPath || '';
  await buildTree(media);
  clearWall();
  if (result?.rootPath && window.desktop?.rememberFolder) window.desktop.rememberFolder(result.rootPath);
  if (autoOpen) {
    const root = [...(children.get('') || [])][0] || [...folders.keys()][0];
    if (root) selectDirectory(root);
  }
  return true;
}

dropOn(sidebar, async event => {
  setTreeLoading(true, '正在读取文件…');
  try {
    const result = await dropped(event, true);
    if (!(await openFolderResult(result))) notify('文件夹中没有视频文件');
  } finally {
    setTreeLoading(false);
  }
});
dropOn(wall, async event => {
  const result = await dropped(event, false);
  await addVideos(result.files || result, true);
});

async function choose() {
  if (window.desktop?.selectFolder) {
    setTreeLoading(true, '正在读取文件…');
    try {
      const result = await window.desktop.selectFolder();
      if (!(await openFolderResult(result))) notify('文件夹中没有视频文件');
    } finally {
      setTreeLoading(false);
    }
  } else input.click();
}

document.querySelector('#chooseButton').onclick = choose;
input.onchange = async () => {
  const files = [...input.files];
  if (!(await openFolderResult({ files, rootPath: '' }))) notify('文件夹中没有视频文件');
};
document.querySelector('#fullscreenButton').onclick = () => document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.();
document.querySelector('#hideSidebar').onclick = () => { sidebar.classList.add('hidden'); document.querySelector('#showSidebar').style.display = 'block'; };
document.querySelector('#showSidebar').onclick = () => { sidebar.classList.remove('hidden'); document.querySelector('#showSidebar').style.display = 'none'; };
muteButton.onclick = () => {
  muted = !muted;
  cards.forEach(item => {
    item.globalOverride = false;
    applyMuteState(item);
  });
  muteButton.textContent = muted ? '🔇' : '🔊';
  muteButton.title = muted ? '取消全部静音' : '一键静音';
};
pauseAllButton?.addEventListener('click', () => {
  allPaused = !allPaused;
  if (allPaused) pauseAllVideos();
  else playVisibleVideos();
  updatePauseAllButton();
});
updatePauseAllButton();

const sizeSteps = [6, 5, 4, 3, 2];
function normalizeColumnCount(value) {
  const count = Number.parseInt(value, 10);
  return Number.isFinite(count) ? Math.max(1, Math.min(20, count)) : 4;
}
function getColumnCount() {
  return normalizeColumnCount(columnInput?.value);
}
function persistColumnCount(columns) {
  try { localStorage.setItem(columnStorageKey, String(columns)); } catch (_) {}
}
function updateWallSize() {
  const index = Math.max(0, Math.min(sizeSteps.length - 1, Number(sizeRange?.value || 3) - 1));
  const columns = getColumnCount();
  wall.style.setProperty('--wall-columns', String(columns));
  if (columnInput && columnInput.value !== String(columns)) columnInput.value = String(columns);
  if (sizeValue) sizeValue.textContent = ['最小', '较小', '标准', '较大', '最大'][index];
}
sizeRange?.addEventListener('input', () => {
  const index = Math.max(0, Math.min(sizeSteps.length - 1, Number(sizeRange.value) - 1));
  const columns = sizeSteps[index];
  if (columnInput) columnInput.value = String(columns);
  persistColumnCount(columns);
  updateWallSize();
  if (activeDir) addVideos(filesForDirectory(activeDir), true);
});
function applyColumnInput() {
  const columns = getColumnCount();
  columnInput.value = String(columns);
  persistColumnCount(columns);
  updateWallSize();
  if (activeDir) addVideos(filesForDirectory(activeDir), true);
}
columnInput?.addEventListener('change', applyColumnInput);
columnInput?.addEventListener('keydown', event => {
  if (event.key === 'Enter') {
    event.preventDefault();
    applyColumnInput();
    columnInput.blur();
  }
});
try {
  if (columnInput) columnInput.value = String(normalizeColumnCount(localStorage.getItem(columnStorageKey)));
} catch (_) {}
updateWallSize();

modeButtons.forEach(button => button.addEventListener('click', () => {
  loadMode = button.dataset.loadMode || 'video';
  modeButtons.forEach(item => {
    const active = item === button;
    item.classList.toggle('active', active);
    item.setAttribute('aria-pressed', String(active));
  });
  const current = activeDir && filesForDirectory(activeDir).some(matchesMode) ? activeDir : [...folders.keys()].find(dir => filesForDirectory(dir).some(matchesMode));
  if (current) selectDirectory(current);
  else clearWall();
}));

let globalActionsVisible = false;
function updateGlobalActions(event) {
  if (!globalActions) return;
  const near = window.innerWidth - event.clientX < 180 && window.innerHeight - event.clientY < 120;
  if (near === globalActionsVisible) return;
  globalActionsVisible = near;
  globalActions.classList.toggle('visible', near);
}
window.addEventListener('mousemove', updateGlobalActions, { passive: true });
globalActions?.addEventListener('mouseenter', () => globalActions.classList.add('visible'));

async function restoreLastFolder() {
  if (!window.desktop?.restoreFolder) return;
  setTreeLoading(true, '正在恢复上次文件夹…');
  try {
    const result = await window.desktop.restoreFolder();
    if (result?.files?.length) await openFolderResult(result);
  } catch (_) {
    // A deleted or inaccessible previous folder should not prevent startup.
  } finally {
    setTreeLoading(false);
  }
}
restoreLastFolder();
