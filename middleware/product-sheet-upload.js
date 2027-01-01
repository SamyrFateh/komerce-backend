/**
 * @komerce-arch-lite
 * @role product-sheet-upload
 * @domain catalog
 * @layer middleware
 * @owner catalog
 * @purpose Photos et justificatifs d'une fiche produit : contrôlés, téléversés par le serveur, effacés si la création échoue.
 * @db-read none
 * @db-write none
 * @db-txn none
 * @impact-areas catalog,market-delegation
 */
'use strict';

const { createHash } = require('crypto');
const upload = require('./upload');
const storage = require('../services/product-media-storage');

/** Plusieurs couleurs, plusieurs vues : même plafond que la fiche à valider. */
const PHOTOS_MAX = 30;
const receive = upload.fields([{ name: 'photos', maxCount: PHOTOS_MAX }, { name: 'proofs', maxCount: 5 }]);

/** `req.files` est remis à plat pour le contrôle de signature existant. */
function flatten(req, res, next) {
  req.sheetFiles = req.files || {};
  req.files = [...(req.sheetFiles.photos || []), ...(req.sheetFiles.proofs || [])];
  next();
}

async function withStoredFiles(req, folder, work) {
  const stored = [];
  const put = async (file, target, privateFile = false) => { const saved = await storage.uploadProductImage(file, target, { privateFile }); stored.push(saved); return saved; };
  try {
    const photos = []; const proofs = [];
    // Cinq envois à la fois, ordre gardé. Un échec attend les autres : tout fichier déjà stocké est effacé.
    const files = req.sheetFiles?.photos || [];
    for (let i = 0; i < files.length; i += 5) {
      const sent = await Promise.allSettled(files.slice(i, i + 5).map(file => put(file, folder)));
      const failed = sent.find(x => x.status === 'rejected');
      if (failed) throw failed.reason;
      photos.push(...sent.map(x => x.value.url));
    }
    for (const file of req.sheetFiles?.proofs || []) {
      const saved = await put(file, `commercial-proofs/${folder}`, true);
      proofs.push({ url: saved.url, file_id: saved.fileId || null, sha256: createHash('sha256').update(file.buffer).digest('hex'), name: String(file.originalname || '').slice(0, 120), private: true });
    }
    return await work({ photos, proofs });
  } catch (error) {
    for (const saved of stored) if (saved.fileId) await storage.deleteProductImage(saved.fileId).catch(() => {});
    throw error;
  }
}

module.exports = { PHOTOS_MAX, accept: [receive, flatten, upload.validateMagicBytes], withStoredFiles };
