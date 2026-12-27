// Contrôle des traductions : chaque texte montré à un membre (erreur, notification, message système) a sa version anglaise.
// Usage : npm run controle (lancé aussi par GitHub)
import fs from 'node:fs';
import path from 'node:path';
import { known } from '../src/lib/langue.js';

const root = new URL('../src/', import.meta.url).pathname;
const files = fs.readdirSync(root, { recursive: true }).filter((f) => f.endsWith('.js')).map(String);

// Lit toutes les chaînes d'un fichier : '…', "…" et `…` (les ${…} deviennent une valeur quelconque)
function strings(src) {
  const out = [];
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (c === '/' && src[i + 1] === '/' && src[i - 1] !== ':') { i = src.indexOf('\n', i); if (i < 0) break; continue; }
    if (c === '/' && src[i + 1] === '*') { i = src.indexOf('*/', i) + 1; continue; }
    if (c === '/' && /[(,=:[!&|?{};\s]/.test(src[i - 1]) && src[i + 1] !== ' ') { // expression régulière
      let cls = false;
      for (i++; i < src.length && (cls || src[i] !== '/') && src[i] !== '\n'; i++) { if (src[i] === '\\') i++; else if (src[i] === '[') cls = true; else if (src[i] === ']') cls = false; }
      continue;
    }
    if (c !== "'" && c !== '"' && c !== '`') continue;
    const start = i; let text = '';
    for (i++; i < src.length && src[i] !== c; i++) {
      if (src[i] === '\\') { text += src[++i]; continue; }
      if (c === '`' && src[i] === '$' && src[i + 1] === '{') {
        let depth = 1; const from = i + 2;
        for (i += 2; depth; i++) { if (src[i] === '{') depth++; else if (src[i] === '}') depth--; }
        i--; out.push(...strings(src.slice(from, i)).map((s) => ({ ...s, before: `\${${s.before}`, start })));
        text += '§'; continue;
      }
      text += src[i];
    }
    out.push({ text, start, before: src.slice(Math.max(0, start - 70), start) });
  }
  return out;
}

// Ce qui est montré à un membre : erreurs, messages des champs, notifications, messages de la conversation
const SHOWN = /(?:\bbad|\bforbidden|\bnotFound)\(\s*$|HttpError\(\s*\d+,\s*$|message:\s*$|\berror:\s*(?:tr\()?$|\.(?:min|max|refine)\([^'"`]*,\s*$|traduire\(\s*$|\blabel:\s*$/;
const missing = [];
let checked = 0;
for (const f of files) {
  if (f === 'lib/langue.js') continue;
  const src = fs.readFileSync(path.join(root, f), 'utf8');
  const all = strings(src);
  const line = (n) => src.slice(0, n).split('\n').length;
  const check = ({ text, start }) => {
    if (!/\p{L}{3}/u.test(text) || /^[a-z_]+$|^l\.country/.test(text)) return;
    checked++;
    if (!known(text.replaceAll('§', '7'))) missing.push(`${f}:${line(start)} : ${text}`);
  };
  for (const s of all) if (SHOWN.test(s.before)) check(s);
  // notify(membre, genre, titre, texte, lien) et postMessage(…) : textes écrits en français dans la même instruction
  for (const m of src.matchAll(/\b(?:notify|postMessage)\(/g)) {
    const end = src.indexOf(';\n', m.index);
    for (const s of all) if (s.start > m.index && s.start < end && !s.before.startsWith('${') && /^[«A-ZÀ-Ý§]/.test(s.text) && /[a-zà-ÿ]{3}/.test(s.text) && s.text !== 'Photo' && !/^INSERT /.test(s.text)) check(s);
  }
}
const list = [...new Set(missing)];
if (list.length) { console.error(`${list.length} texte(s) sans version anglaise :\n${list.join('\n')}`); process.exit(1); }
console.log(`Traductions complètes : ${checked} textes contrôlés.`);
