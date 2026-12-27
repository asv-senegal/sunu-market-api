// Compression des images à l'envoi : économise les forfaits de données et supprime les métadonnées (position GPS, appareil)
import sharp from 'sharp';
import fs from 'node:fs/promises';
import path from 'node:path';

// Netteté minimale d'une photo d'identité, mesurée sur une image ramenée à 800 px. Seuil réglé sur des photos réelles :
// nettes de 1,5 à 4,6 ; floues de 0,4 à 1,0. Il ne refuse que le flou marqué.
const COTE_MIN = 300;
const NETTETE_MIN = 0.6;
export async function nettete(file) {
  const { width = 0, height = 0 } = await sharp(file).metadata();
  const buf = await sharp(file).resize({ width: 800, height: 800, fit: 'inside', withoutEnlargement: true }).greyscale().png().toBuffer();
  return { cote: Math.min(width, height), valeur: (await sharp(buf).stats()).sharpness };
}
export const estNette = async (file) => { const n = await nettete(file); return n.cote >= COTE_MIN && n.valeur >= NETTETE_MIN; };

export async function optimize(file, { max = 1280, quality = 78, format = 'webp' } = {}) {
  const out = file.path.replace(/\.[a-z]+$/i, '') + (format === 'webp' ? '.webp' : '.jpg');
  // L'image est lue en mémoire : aucun fichier ne reste ouvert pendant l'écriture du résultat
  // (sous Windows, réécrire un fichier encore ouvert par sharp échoue, par exemple .jpg → .jpg).
  const input = await fs.readFile(file.path);
  const img = sharp(input, { failOn: 'error' }).rotate().resize({ width: max, height: max, fit: 'inside', withoutEnlargement: true });
  const buf = format === 'webp' ? await img.webp({ quality }).toBuffer() : await img.jpeg({ quality, mozjpeg: true }).toBuffer();
  await fs.writeFile(out, buf);
  if (out !== file.path) await fs.rm(file.path, { force: true });
  file.path = out;
  file.filename = path.basename(out);
  return file;
}
