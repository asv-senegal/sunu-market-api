// Boutiques provisoires de Dakar, pour montrer le marché avant l'ouverture.
// Créer (ou recréer) : npm run provisoires            Supprimer : npm run provisoires -- --supprimer
import { db } from '../src/db.js';
import { creerProvisoires, supprimerProvisoires } from '../src/lib/provisoires.js';

if (process.argv.includes('--supprimer')) console.log(`boutiques provisoires supprimées : ${await db.tx((t) => supprimerProvisoires(t))}`);
else {
  const r = await db.tx((t) => creerProvisoires(t));
  console.log(`boutiques provisoires en ligne : ${r.boutiques}, annonces : ${r.annonces}`);
}
await db.end();
