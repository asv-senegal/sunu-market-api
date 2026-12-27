# Tsena Market : API (backend)

API de Tsena Market : comptes vérifiés, catalogue, boutiques, Tsena Chat, commandes en paiement direct, Tsena IA et crédits, paiements des services, administration. Elle est utilisée par le site (dépôt **sunu-market-web**). Document confidentiel, réservé à l'équipe.

## Technologies

Node.js 22, Express 5, PostgreSQL (Neon en production), Zod, JWT, Multer et Sharp pour les images, API Anthropic pour Tsena IA.

## Démarrage

```bash
npm install
cp .env.example .env      # DATABASE_URL, JWT_SECRET, etc.
npm run migrate           # applique migrations/*.sql
npm run seed              # 12 catégories et 93 sous-catégories
npm run seed -- --demo    # (facultatif, hors production) comptes, boutiques et annonces fictifs
npm run seed:history      # (facultatif, hors production) 12 mois d’historique fictif pour les tableaux de bord
npm run create-admin -- "+221XXXXXXXXX" "MotDePasseDe12Caracteres" "Prénom" "Nom"
npm run dev               # http://localhost:4000
```

| Commande | Rôle |
|---|---|
| `npm run dev` | Développement (redémarre à chaque modification) |
| `npm run demo` | API + simulateur Tsena IA local, sans clé Anthropic |
| `npm start` | Production |
| `npm test` | 16 tests de bout en bout (base dédiée, voir `.env.test.example`) |
| `npm run couverture` | Les mêmes tests, avec la part de code couverte ; échoue sous 80 % |
| `npm run controle` | Cherche une clé, un mot de passe ou un ancien nom oublié, puis tout message sans version anglaise |
| `npm run mock-ai` | Simulateur de l'API Anthropic seul (port 4100) |

## Règles métier

- **Vérification obligatoire** (pièce et selfie) avant toute action. Les images sont supprimées dès la décision (loi n° 2008-12).
- **Paiement direct entre membres**, échanges et commandes dans Tsena Chat. L'API n'encaisse que les services : abonnement, crédits Tsena IA, mise en avant, campagnes, publicité.
- **Abonnement réservé aux boutiques** : 14 jours d'essai, puis 2 500 FCFA par an.
- **Tsena IA** pour chaque membre : recherche 20 crédits, négociation 60 (acheteur), réponse 10 (vendeur) ; l'assistant et la rédaction d'annonces sont comptés à l'usage. 4 000 crédits pour 1 000 FCFA, plus 1 % de commission. Le prix de chaque offre est calculé par des règles (`src/lib/regles-prix.js`), le budget et le prix minimum ne sont jamais envoyés à l'autre membre ni au modèle, et une commande naît seulement de l'accord des deux membres.
- **Identité** : contrôle humain par défaut. Le contrôle automatique (Didit) demande `DIDIT_API_KEY`, `EMPREINTE_SECRET` et le réglage `identity_auto_enabled`, après la réponse de la CDP.
- **Dépenses** (`src/lib/depenses.js`) : plafond de 200 000 FCFA par mois, alertes à 80 % et 100 %. **Conservation** (`src/lib/conservation.js`) : suppression quotidienne des données arrivées à leur terme.
- **Idempotence** (`src/lib/idempotency.js`) : paiements, commandes, messages Tsena Chat et Tsena IA acceptent l'en-tête `Idempotency-Key`. Une demande renvoyée (double clic, nouvel essai réseau) renvoie la première réponse au lieu de recréer ; même clé avec un autre contenu : 422 ; demande encore en cours : 409 `request_in_progress`. Clés conservées 24 h. Une référence de transaction déclarée ne sert qu'à un seul paiement (index unique).
- **Journal d'audit** en ajout seul, empreintes chaînées (`GET /api/admin/audit/verify`).

## Organisation

```
src/routes/   auth, me, catalog, seller, smia, payments, social (Tsena Chat, commandes, avis, signalements), admin
src/lib/      auth, credits, smia (Anthropic), payments (Wave, Orange Money), sms, images, settings, audit
migrations/   schéma SQL versionné
scripts/      migrate, seed (taxonomy.json), create-admin, mock-anthropic, demo
test/         flow.test.js, smia.test.js
```

## Déploiement

Mise en ligne automatique sur PlanetHoster N0C par GitHub Actions (tests, FTP, SSH) : voir **[DEPLOYMENT.md](DEPLOYMENT.md)** et `.github/workflows/deploy.yml`. Démarrage par Passenger : `server.cjs` ; tâches de fond par cron : `npm run jobs`.

- Variables : voir `.env.example`. La clé `ANTHROPIC_API_KEY` reste uniquement sur le serveur.
- `WEB_ORIGIN` doit contenir l'adresse publique du site.
- Les fichiers envoyés sont stockés dans `storage/` : en production, prévoir un disque persistant ou un stockage objet.
- Webhooks : `POST /api/payments/webhooks/wave` et `POST /api/payments/webhooks/orange-money` (définir `API_PUBLIC_URL`).
- Tâches de fond (`src/lib/jobs.js`, lancées avec le serveur) : rapprochement des paiements Wave et Orange Money restés en attente (contrôles espacés, 7 jours maximum) et rappels d'abonnement (7 jours avant, la veille, à l'expiration ; notification et SMS selon les préférences). Un verrou PostgreSQL évite les doublons entre serveurs ; `JOBS_DISABLED=1` les coupe sur un serveur.

## Pays & langues

- **Un marché étanche par pays.** Le site envoie `X-Pays` (SN, CI…) et `X-Langue` (fr, en). Pour un membre connecté, le pays vient toujours de son compte ; dans un autre pays il est simple visiteur, sans nom ni contact des vendeurs. La base refuse elle aussi de relier deux pays (clés composées de la migration 008). Contrôle : `test/pays.test.js`, un échec bloque la mise en ligne.
- **Une personne, un compte par pays** (`persons`, `users.person_id`) : `/api/me/accounts` pour passer de l'un à l'autre, `/api/me/move` pour déménager.
- **Ouvrir un pays** : administration, Pays & Langues. Le Sénégal est ouvert, les autres sont « bientôt ». Hors zone FCFA, le taux et tous les tarifs sont exigés. Les colonnes de montants gardent leur nom en `_fcfa` ; la monnaie est dans la colonne `currency`.
- **Textes** : écrits en français dans le code, leur version anglaise est dans `src/i18n/en.json`.
- Liste des pays : [world-countries](https://github.com/mledoze/countries), licence ODbL.
