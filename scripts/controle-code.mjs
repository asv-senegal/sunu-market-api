// Contrôle avant envoi : aucune clé ni mot de passe dans le code, aucun ancien nom visible.
// Usage : npm run controle   (lancé aussi par GitHub à chaque proposition de modification)
import { execSync } from 'node:child_process';
import fs from 'node:fs';

const SECRETS = [
  ['clé Anthropic', /sk-ant-[A-Za-z0-9_-]{20,}/], ['clé Wave', /wave_(sn|ci|ml|bf)_(prod|test)_[A-Za-z0-9_-]{16,}/],
  ['clé AWS', /AKIA[0-9A-Z]{16}/], ['jeton GitHub', /gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}/],
  ['clé Google', /AIza[0-9A-Za-z_-]{35}/], ['clé privée', /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ['jeton de session', /eyJ[A-Za-z0-9_-]{20,}\.eyJ[A-Za-z0-9_-]{20,}\./],
  ['adresse de base avec mot de passe', /postgres(ql)?:\/\/[^\s:/]+:(?!PASSWORD|MOT_DE_PASSE|postgres@127)[^\s@]+@/],
  ['mot de passe écrit dans le code', /(PASSWORD|SECRET|TOKEN|API_KEY)\s*(\|\||\?\?)\s*['"][^'"]{6,}['"]/],
];
const OLD = /Sunu-Market|SunuMarket|\bSM-(IA|Chat)\b/;
const files = execSync('git ls-files -co --exclude-standard', { encoding: 'utf8' }).split('\n')
  .filter((f) => f && fs.existsSync(f) && !/\.(png|jpe?g|webp|ico|woff2?)$|^package-lock\.json$|^scripts\/controle-code\.mjs$/.test(f));
const found = [];
for (const f of files) {
  if (/(^|\/)\.env($|\.)/.test(f) && !f.endsWith('.env.example')) found.push(`${f} : fichier de clés à retirer du dépôt`);
  fs.readFileSync(f, 'utf8').split('\n').forEach((l, i) => {
    for (const [name, re] of SECRETS) if (re.test(l)) found.push(`${f}:${i + 1} : ${name}`); // la valeur n'est jamais affichée
    // Les migrations déjà appliquées ne sont pas réécrites
    if (!f.startsWith('migrations/') && OLD.test(l)) found.push(`${f}:${i + 1} : ancien nom`);
  });
}
if (found.length) { console.error(`${found.length} point(s) à corriger :\n${found.join('\n')}`); process.exit(1); }
console.log(`Contrôle réussi : ${files.length} fichiers, aucune clé, aucun ancien nom.`);
