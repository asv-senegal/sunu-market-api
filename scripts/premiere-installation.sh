#!/usr/bin/env bash
# Première installation de l'API sur le serveur : le mot de passe de la base et celui de l'administrateur sont
# demandés au clavier, sans être affichés ni gardés dans l'historique.
# Usage : bash scripts/premiere-installation.sh <nom de la base> <utilisateur de la base> [fichier]
# Sans terminal : le fichier (scripts/installation.modele.txt rempli, droits 600) remplace le clavier. Il est effacé
# dès que l'installation a réussi ; tant qu'une ligne est vide, rien n'est lancé.
set -euo pipefail
cd "$(dirname "$0")/.."
fail() { printf '\nArrêt : %s\n' "$1"; exit 1; }
[ $# -eq 2 ] || [ $# -eq 3 ] || fail "indiquez le nom de la base puis l'utilisateur."
[ -f .env ] || fail ".env absent."
DB="$1"; DBUSER="$2"; FICHIER="${3:-}"

# Valeur d'une ligne « Nom : valeur » du fichier, sans les espaces autour ni le retour chariot de Windows.
champ() { sed -n "s/^$1[[:space:]]*:[[:space:]]*//p" "$FICHIER" | head -1 | sed 's/[[:space:]]*$//'; }
if [ -n "$FICHIER" ]; then
  [ -f "$FICHIER" ] || exit 0
  DBPASS="$(champ 'Mot de passe de la base')"
  TEL="$(champ 'Téléphone')"; PRENOM="$(champ 'Prénom')"; NOM="$(champ 'Nom')"
  ADMIN_PASSWORD="$(champ 'Mot de passe administrateur')"
  for v in "$DBPASS" "$TEL" "$PRENOM" "$NOM" "$ADMIN_PASSWORD"; do [ -n "$v" ] || exit 0; done
  [ "${#ADMIN_PASSWORD}" -ge 12 ] || fail "le mot de passe administrateur doit avoir 12 caractères au moins."
else
  read -rsp "1. Mot de passe de la base (invisible) : " DBPASS; echo
fi
PGPASSWORD="$DBPASS" PGCONNECT_TIMEOUT=10 psql -h localhost -U "$DBUSER" -d "$DB" -qtAc 'SELECT 1' >/dev/null || fail "connexion à la base refusée : vérifiez le mot de passe et relancez."
umask 077
{ grep -v '^DATABASE_URL=' .env || true
  DB="$DB" DBUSER="$DBUSER" DBPASS="$DBPASS" node -e '
    const u = new URL("postgresql://localhost:5432");
    u.username = process.env.DBUSER; u.password = encodeURIComponent(process.env.DBPASS); u.pathname = process.env.DB;
    console.log("DATABASE_URL=" + u.href);'
} > .env.nouveau
mv .env.nouveau .env
unset DBPASS
npm run -s migrate
npm run -s seed

if [ -z "$FICHIER" ]; then
  echo; echo "2. Premier administrateur"
  read -rp "   Téléphone (ex. 771234567) : " TEL
  read -rp "   Prénom : " PRENOM
  read -rp "   Nom : " NOM
  while :; do
    read -rsp "   Mot de passe, 12 caractères au moins (invisible) : " ADMIN_PASSWORD; echo
    read -rsp "   Le même, une seconde fois : " ENCORE; echo
    [ "$ADMIN_PASSWORD" = "$ENCORE" ] && [ "${#ADMIN_PASSWORD}" -ge 12 ] && break
    echo "   Mots de passe différents ou trop courts, recommencez."
  done
fi
ADMIN_PASSWORD="$ADMIN_PASSWORD" npm run -s create-admin -- "$TEL" "" "$PRENOM" "$NOM"
mkdir -p storage/public storage/private tmp && touch tmp/restart.txt
[ -z "$FICHIER" ] || rm -f "$FICHIER"
echo; echo "Installation terminée."
