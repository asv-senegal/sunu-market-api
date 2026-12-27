import { ZodError, z } from 'zod';
import { traduire, known } from './langue.js';

z.config(z.locales.fr());

export class HttpError extends Error {
  constructor(status, message, code) { super(message); this.status = status; this.code = code; }
}
export const bad = (m, c) => new HttpError(400, m, c);
export const forbidden = (m = 'Action non autorisée.', c = 'forbidden') => new HttpError(403, m, c);
export const notFound = (m = 'Élément introuvable.') => new HttpError(404, m, 'not_found');

// Valide req.body / req.query avec un schéma zod
export const parse = (schema, data) => schema.parse(data);

export function errorHandler(err, req, res, _next) {
  const tr = (m) => traduire(m, req.langue);
  if (err instanceof ZodError) {
    // Messages propres à Zod : seuls ceux de l'application sont traduits, les autres deviennent « Invalid value. »
    const field = (m) => (req.langue === 'en' && !known(m) ? 'Invalid value.' : tr(m));
    const fields = Object.fromEntries(Object.entries(z.flattenError(err).fieldErrors).map(([k, v]) => [k, v.map(field)]));
    return res.status(400).json({ error: tr('Certains champs sont invalides.'), code: 'validation', fields });
  }
  if (err instanceof HttpError) return res.status(err.status).json({ error: tr(err.message), code: err.code });
  if (err?.code === 'LIMIT_FILE_SIZE') return res.status(400).json({ error: tr('Fichier trop lourd (5 Mo maximum).'), code: 'file_size' });
  // Corps de requête refusé par Express : trop lourd, ou illisible
  if (err?.type === 'entity.too.large') return res.status(413).json({ error: tr('Envoi trop lourd.'), code: 'too_large' });
  if (err?.type === 'entity.parse.failed') return res.status(400).json({ error: tr('Requête illisible.'), code: 'bad_json' });
  console.error(err);
  res.status(500).json({ error: tr('Erreur interne. Réessayez dans un instant.'), code: 'internal' });
}
