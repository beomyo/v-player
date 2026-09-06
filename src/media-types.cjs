const path = require('path');

const videoExtensions = new Set(['mp4','m4v','webm','ogv','ogg','mov','avi','mkv','mpeg','mpg','mpe','3gp','3g2','ts','mts','m2ts','wmv','flv','f4v','asf','vob']);
const imageExtensions = new Set(['jpg','jpeg','png','gif','webp','bmp','avif','tif','tiff']);
const mediaExtensions = new Set([...videoExtensions, ...imageExtensions]);

function isMediaFile(name) {
  return mediaExtensions.has(path.extname(name).slice(1).toLowerCase());
}

module.exports = { isMediaFile, mediaExtensions };
