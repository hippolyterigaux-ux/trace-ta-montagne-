#!/usr/bin/env bash
# Lit les bulletins d'avalanche et les publie dans la branche « donnees-bra ».
# Lancé par .github/workflows/bra.yml ; la clé arrive par la variable MF_API_KEY.
set -euo pipefail

if [ -z "${MF_API_KEY:-}" ]; then
  echo "::notice::Clé Météo-France absente (secret MF_API_KEY) : rien à faire."
  exit 0
fi

BRANCHE=donnees-bra
SORTIE="$(mktemp -d)"

# On repart des bulletins déjà publiés : un massif dont la lecture échoue garde le sien.
if git fetch --quiet --depth 1 origin "$BRANCHE" 2>/dev/null; then
  git archive FETCH_HEAD | tar -x -C "$SORTIE"
fi
AVANT="$(cd "$SORTIE" && find . -type f -name '*.json' ! -name index.json -exec sha256sum {} + 2>/dev/null | sort -k2 | sha256sum)"

BRA_DIR="$SORTIE/bra" node outils/bra-maj.mjs

APRES="$(cd "$SORTIE" && find . -type f -name '*.json' ! -name index.json -exec sha256sum {} + | sort -k2 | sha256sum)"
if [ "$AVANT" = "$APRES" ]; then
  echo "Aucun bulletin nouveau."
  exit 0
fi

# Un seul enregistrement, sans historique : la branche ne grossit pas.
cat > "$SORTIE/LISEZMOI.md" <<'TXT'
Bulletins d'estimation du risque d'avalanche, mis en forme pour l'appli.
Source : Météo-France (Licence Ouverte 2.0). Fichiers remplacés automatiquement ;
ne rien modifier ici à la main.
TXT
export GIT_INDEX_FILE="$SORTIE.index"
git --work-tree="$SORTIE" add -A
ARBRE="$(git write-tree)"
ENREG="$(GIT_AUTHOR_NAME=bulletins GIT_AUTHOR_EMAIL=bulletins@users.noreply.github.com GIT_COMMITTER_NAME=bulletins GIT_COMMITTER_EMAIL=bulletins@users.noreply.github.com \
  git commit-tree "$ARBRE" -m "Bulletins avalanche du $(date -u '+%F %H:%M') UTC")"
git push --quiet --force origin "$ENREG:refs/heads/$BRANCHE"
echo "Bulletins publiés."
