/**
 * @komerce-arch-lite
 * @role product-video-upload
 * @domain catalog
 * @layer middleware
 * @owner catalog
 * @purpose Vidéo déposée dans la fiche produit : une seule, 40 Mo au plus, type lu dans le fichier et jamais dans son nom.
 * @db-read none
 * @db-write none
 * @db-txn none
 * @impact-areas catalog,market-delegation
 */
'use strict';

const multer = require('multer');

const MAX_MB = 40;
const receive = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_MB * 1024 * 1024, files: 1 } }).single('video');

/** MP4 et MOV portent « ftyp » à l'octet 4 ; WebM commence par l'en-tête EBML et se déclare « webm ». */
function detect(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) return null;
  if (buffer.toString('latin1', 4, 8) === 'ftyp') return buffer.toString('latin1', 8, 12) === 'qt  ' ? 'video/quicktime' : 'video/mp4';
  if (buffer.readUInt32BE(0) === 0x1a45dfa3 && buffer.subarray(0, 64).includes('webm')) return 'video/webm';
  return null;
}

function accept(req, res, next) {
  receive(req, res, error => {
    if (error) return res.status(error.code === 'LIMIT_FILE_SIZE' ? 413 : 400).json({ code: 'sheet_video_refused', error: error.code === 'LIMIT_FILE_SIZE' ? `Vidéo trop lourde : ${MAX_MB} Mo au plus.` : 'Vidéo refusée.' });
    const type = detect(req.file?.buffer);
    if (!type) return res.status(422).json({ code: 'sheet_video_invalid', error: 'Vidéo MP4, WebM ou MOV requise.' });
    req.file.detectedMimeType = type;
    return next();
  });
}

module.exports = { accept, detect, MAX_MB };
