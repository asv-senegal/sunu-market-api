// Photo de test : des formes au contour net (passe le contrôle de netteté), ou la même image floutée
import sharp from 'sharp';
const formes = Array.from({ length: 60 }, (_, i) => `<rect x="${(i * 97) % 760}" y="${(i * 53) % 560}" width="40" height="28" fill="hsl(${i * 31},60%,${20 + (i % 6) * 12}%)"/>`).join('');
const base = sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600"><rect width="800" height="600" fill="#ddd"/>${formes}</svg>`));
export const nette = await base.clone().jpeg({ quality: 88 }).toBuffer();
export const floue = await sharp(nette).blur(14).jpeg({ quality: 88 }).toBuffer();
