#!/usr/bin/env bash
# Installe (ou réinstalle par-dessus, sans rien effacer) « les potes » sur un serveur
# Ubuntu ou Debian. À lancer en administrateur :
#
#   curl -fsSL https://raw.githubusercontent.com/hippolyterigaux-ux/trace-ta-montagne-/potes/serveur/installer.sh \
#     | sudo DOMAINE=mon-serveur.exemple.fr NOM="Les potes" bash
#
# Ce qu'il fait :
#   1. installe git, rsync et Node.js s'ils manquent ;
#   2. récupère l'appli et le serveur dans /opt/potes (branche « potes » du dépôt) ;
#   3. crée un service qui tourne sous un utilisateur sans droits, données dans /var/lib/potes ;
#   4. programme une mise à jour automatique toutes les 5 minutes depuis le dépôt ;
#   5. si DOMAINE est donné ET que les ports 80 et 443 sont libres (ou déjà tenus par Caddy),
#      installe Caddy pour le HTTPS. Sinon il ne touche à rien d'autre et explique quoi faire.
#
# Il ne modifie aucun autre service du serveur et ne supprime jamais de données.
set -euo pipefail

DEPOT="${DEPOT:-https://github.com/hippolyterigaux-ux/trace-ta-montagne-.git}"
BRANCHE="${BRANCHE:-potes}"
NOM="${NOM:-Les potes}"
DOMAINE="${DOMAINE:-}"
PORT="${PORT:-8787}"
# Adresse d'écoute du service. 127.0.0.1 suffit sauf si le programme qui tient déjà les ports
# 80/443 tourne dans Docker : donner alors l'adresse du pont Docker (souvent 172.17.0.1).
HOTE="${HOTE:-127.0.0.1}"
RACINE="${RACINE:-}"            # pour les essais : tout s'installe sous ce dossier
BASE="$RACINE/opt/potes"
DONNEES="$RACINE/var/lib/potes"
UNITES="$RACINE/etc/systemd/system"
OUTIL="$RACINE/usr/local/sbin/potes-maj"

dire() { printf '\n== %s\n' "$*"; }
[ "$(id -u)" = 0 ] || { echo "À lancer en administrateur (avec sudo)."; exit 1; }
case "$NOM" in *[\"\\\$\`]*|*$'\n'*) echo "NOM : pas de guillemet, de barre oblique inverse ni de dollar."; exit 1;; esac
case "$DOMAINE" in ""|*[!A-Za-z0-9.-]*) [ -z "$DOMAINE" ] || { echo "DOMAINE : un nom comme mon-serveur.exemple.fr"; exit 1; };; esac
case "$PORT" in *[!0-9]*|"") echo "PORT : un nombre."; exit 1;; esac
case "$HOTE" in 0.0.0.0|""|*[!0-9.]*) echo "HOTE : une adresse interne du serveur (127.0.0.1 ou celle du pont Docker), jamais 0.0.0.0."; exit 1;; esac

dire "Logiciels nécessaires"
besoin=""
for c in git rsync curl; do command -v "$c" >/dev/null 2>&1 || besoin="$besoin $c"; done
command -v node >/dev/null 2>&1 || besoin="$besoin nodejs"
if [ -n "$besoin" ]; then
  command -v apt-get >/dev/null 2>&1 || { echo "Il manque :$besoin (et ce système n'a pas apt-get)."; exit 1; }
  DEBIAN_FRONTEND=noninteractive apt-get update -qq
  # shellcheck disable=SC2086
  DEBIAN_FRONTEND=noninteractive apt-get install -y -qq $besoin
fi
NODE="$(command -v node)"
majeur="$("$NODE" -p 'process.versions.node.split(".")[0]')"
[ "$majeur" -ge 18 ] || { echo "Node.js $majeur est trop ancien (il faut 18 ou plus)."; exit 1; }
echo "Node.js $("$NODE" -v), git $(git --version | awk '{print $3}')"

dire "Utilisateur du service"
id potes >/dev/null 2>&1 || useradd --system --home-dir /var/lib/potes --shell /usr/sbin/nologin potes
mkdir -p "$BASE" "$DONNEES" "$UNITES" "$(dirname "$OUTIL")"
chown potes:potes "$DONNEES" 2>/dev/null || true
chmod 700 "$DONNEES"

dire "Outil de mise à jour"
cat > "$OUTIL" <<MAJ
#!/usr/bin/env bash
# Met « les potes » à jour depuis le dépôt (lancé toutes les 5 minutes ; sans effet s'il n'y a rien de neuf).
set -euo pipefail
BASE="$BASE"
if [ ! -d "\$BASE/depot/.git" ]; then
  git clone --quiet --depth 1 --branch "$BRANCHE" "$DEPOT" "\$BASE/depot"
  avant=""
else
  avant="\$(git -C "\$BASE/depot" rev-parse HEAD)"
  git -C "\$BASE/depot" fetch --quiet --depth 1 origin "$BRANCHE"
  [ "\$(git -C "\$BASE/depot" rev-parse FETCH_HEAD)" = "\$avant" ] && [ -d "\$BASE/appli" ] && exit 0
  # On vérifie le nouveau serveur avant de l'adopter : s'il ne démarre pas, on garde l'ancien.
  essai="\$(mktemp -d)"
  trap 'rm -rf "\$essai"' EXIT
  git -C "\$BASE/depot" archive FETCH_HEAD serveur | tar -x -C "\$essai"
  for f in "\$essai"/serveur/serveur.js "\$essai"/serveur/lib/*.js; do "$NODE" --check "\$f"; done
  git -C "\$BASE/depot" reset --quiet --hard FETCH_HEAD
fi
# L'appli servie aux téléphones : tout sauf le serveur, les outils et les fichiers du dépôt.
mkdir -p "\$BASE/appli"
rsync -a --delete --exclude .git --exclude .github --exclude .gitignore --exclude serveur --exclude outils --exclude README.md "\$BASE/depot/" "\$BASE/appli/"
if systemctl is-active --quiet potes 2>/dev/null; then systemctl restart potes; fi
echo "À jour : \$(git -C "\$BASE/depot" log -1 --format='%h %s')"
MAJ
chmod 755 "$OUTIL"
"$OUTIL"

dire "Service"
cat > "$UNITES/potes.service" <<UNITE
[Unit]
Description=Les potes (sorties en montagne)
After=network.target

[Service]
User=potes
Group=potes
WorkingDirectory=$BASE/depot/serveur
ExecStart=$NODE $BASE/depot/serveur/serveur.js
Environment=PORT=$PORT
Environment=HOST=$HOTE
Environment=DATA_DIR=$DONNEES
Environment=APP_DIR=$BASE/appli
Environment=PROXY=1
Environment="NOM=$NOM"
Restart=always
RestartSec=2
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ProtectHome=true
ReadWritePaths=$DONNEES

[Install]
WantedBy=multi-user.target
UNITE
cat > "$UNITES/potes-maj.service" <<UNITE
[Unit]
Description=Mise à jour des potes depuis le dépôt

[Service]
Type=oneshot
ExecStart=$OUTIL
UNITE
cat > "$UNITES/potes-maj.timer" <<UNITE
[Unit]
Description=Mise à jour des potes toutes les 5 minutes

[Timer]
OnBootSec=2min
OnUnitActiveSec=5min

[Install]
WantedBy=timers.target
UNITE
systemctl daemon-reload
systemctl enable --quiet --now potes.service potes-maj.timer
systemctl restart potes.service
for _ in 1 2 3 4 5 6 7 8 9 10; do
  curl -fsS "http://$HOTE:$PORT/api/etat" >/dev/null 2>&1 && break
  sleep 1
done
curl -fsS "http://$HOTE:$PORT/api/etat" >/dev/null || { echo "Le service ne répond pas. Voir : journalctl -u potes -n 40"; exit 1; }
echo "Le service répond sur $HOTE:$PORT."

dire "HTTPS"
https="non"
if [ -z "$DOMAINE" ]; then
  echo "Pas de DOMAINE donné : HTTPS non configuré."
else
  occupants="$( { ss -ltnpH 2>/dev/null || true; } | awk '$4 ~ /:(80|443)$/' | { grep -o '"[^"]*"' || true; } | tr -d '"' | sort -u | tr '\n' ' ')"
  if [ -n "$occupants" ] && [ "$occupants" != "caddy " ]; then
    echo "Les ports 80/443 sont déjà tenus par : $occupants"
    echo "Je ne touche pas à ce programme. Il faut lui ajouter une règle qui renvoie"
    echo "https://$DOMAINE vers http://$HOTE:$PORT (dis-moi lequel c'est, je te donne la règle)."
    echo "S'il tourne dans Docker, il ne voit pas 127.0.0.1 : relance cette installation avec"
    echo "HOTE=<adresse du pont Docker> (souvent 172.17.0.1 ; voir : ip -4 addr show docker0)."
  else
    command -v caddy >/dev/null 2>&1 || DEBIAN_FRONTEND=noninteractive apt-get install -y -qq caddy
    fichier="$RACINE/etc/caddy/Caddyfile"
    mkdir -p "$(dirname "$fichier")"
    if grep -q "# potes : début" "$fichier" 2>/dev/null; then
      echo "Caddy connaît déjà les potes."
    else
      # Le fichier fourni d'origine ne sert qu'une page de bienvenue sur le port 80 : on le remplace.
      # Un fichier déjà personnalisé est gardé tel quel, notre bloc s'ajoute à la fin.
      if [ -f "$fichier" ] && grep -Eq '^[[:space:]]*:80[[:space:]]*\{' "$fichier" && ! grep -Eq 'reverse_proxy|^[a-z0-9.-]+\.[a-z]+' "$fichier"; then
        cp "$fichier" "$fichier.avant-potes"; : > "$fichier"
      elif [ -f "$fichier" ]; then
        cp "$fichier" "$fichier.avant-potes"
      fi
      cat >> "$fichier" <<CADDY

# potes : début
$DOMAINE {
	encode zstd gzip
	reverse_proxy $HOTE:$PORT
}
# potes : fin
CADDY
      if caddy validate --config "$fichier" --adapter caddyfile >/dev/null 2>&1; then
        systemctl enable --quiet --now caddy
        systemctl reload caddy
      else
        echo "Caddy refuse la configuration : je remets l'ancienne."
        [ -f "$fichier.avant-potes" ] && cp "$fichier.avant-potes" "$fichier"
        exit 1
      fi
    fi
    https="oui"
  fi
fi

dire "Terminé"
if [ "$https" = oui ]; then echo "Adresse de l'appli : https://$DOMAINE"; else echo "Le service tourne, mais n'est pas encore joignable de l'extérieur en HTTPS."; fi
if [ -f "$DONNEES/code-admin.txt" ]; then
  echo "Code administrateur (à usage unique, pour créer ton compte) : $(tr -d '\n' < "$DONNEES/code-admin.txt" | awk '{print $NF}')"
else
  echo "Un administrateur existe déjà (pas de nouveau code)."
fi
echo "Sauvegarde : tout est dans $DONNEES."
