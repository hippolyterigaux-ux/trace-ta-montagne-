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
# Inscription ouverte à tous, avec vérification de l'adresse par courriel : ajouter INSCRIPTION=courriel.
# Le script demande alors, dans le terminal, l'adresse d'envoi et son mot de passe (pour Gmail : un
# « mot de passe d'application »), les range dans /etc/potes/courriel.env (lisible par root seulement)
# et envoie un courriel d'essai. Il faut un terminal : lancer la commande après « ssh », pas à travers.
# Autre relais que Gmail : SMTP_HOTE=… SMTP_PORT=… ; redemander les réglages : SMTP_REFAIRE=1.
#
# Il ne modifie aucun autre service du serveur et ne supprime jamais de données.
set -euo pipefail

DEPOT="${DEPOT:-https://github.com/hippolyterigaux-ux/trace-ta-montagne-.git}"
BRANCHE="${BRANCHE:-potes}"
NOM="${NOM:-Les potes}"
DOMAINE="${DOMAINE:-}"
PORT="${PORT:-8787}"
ECOUTE="${ECOUTE:-127.0.0.1}"   # adresse d'écoute ; autre chose seulement derrière un proxy qui ne peut pas joindre 127.0.0.1
INSCRIPTION="${INSCRIPTION:-}"  # invitation ou courriel ; vide : le réglage déjà installé, sinon invitation
SMTP_HOTE="${SMTP_HOTE:-smtp.gmail.com}"
SMTP_PORT="${SMTP_PORT:-465}"
SMTP_SECURITE="${SMTP_SECURITE:-}" # vide : tls sur le port 465, starttls sinon
RACINE="${RACINE:-}"            # pour les essais : tout s'installe sous ce dossier
BASE="$RACINE/opt/potes"
DONNEES="$RACINE/var/lib/potes"
UNITES="$RACINE/etc/systemd/system"
OUTIL="$RACINE/usr/local/sbin/potes-maj"
REGLAGES="$RACINE/etc/potes"
COURRIEL="$REGLAGES/courriel.env"

dire() { printf '\n== %s\n' "$*"; }
[ "$(id -u)" = 0 ] || { echo "À lancer en administrateur (avec sudo)."; exit 1; }
case "$NOM" in *[\"\\\$\`]*|*$'\n'*) echo "NOM : pas de guillemet, de barre oblique inverse ni de dollar."; exit 1;; esac
case "$DOMAINE" in ""|*[!A-Za-z0-9.-]*) [ -z "$DOMAINE" ] || { echo "DOMAINE : un nom comme mon-serveur.exemple.fr"; exit 1; };; esac
case "$PORT" in *[!0-9]*|"") echo "PORT : un nombre."; exit 1;; esac
case "$SMTP_PORT" in *[!0-9]*|"") echo "SMTP_PORT : un nombre."; exit 1;; esac
case "$ECOUTE" in ""|*[!0-9a-fA-F.:]*) echo "ECOUTE : une adresse IP, par exemple 127.0.0.1."; exit 1;; esac
case "$SMTP_HOTE" in ""|*[!A-Za-z0-9.-]*) echo "SMTP_HOTE : un nom comme smtp.gmail.com"; exit 1;; esac
case "$SMTP_SECURITE" in ""|tls|starttls|aucune) ;; *) echo "SMTP_SECURITE : tls, starttls ou aucune."; exit 1;; esac
if [ -z "$INSCRIPTION" ]; then
  INSCRIPTION="$(sed -n 's/^Environment=INSCRIPTION=//p' "$UNITES/potes.service" 2>/dev/null | head -1)"
  INSCRIPTION="${INSCRIPTION:-invitation}"
fi
case "$INSCRIPTION" in invitation|courriel) ;; *) echo "INSCRIPTION : invitation ou courriel."; exit 1;; esac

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

if [ "$INSCRIPTION" = courriel ]; then
  dire "Courriels (inscription ouverte, adresse vérifiée par un code)"
  mkdir -p "$REGLAGES"; chmod 700 "$REGLAGES"
  if [ -s "$COURRIEL" ] && [ -z "${SMTP_REFAIRE:-}" ]; then
    echo "Réglages d'envoi déjà enregistrés dans $COURRIEL (SMTP_REFAIRE=1 pour les redemander)."
  else
    if ! { : < /dev/tty; } 2>/dev/null; then
      echo "Il faut un terminal pour saisir le mot de passe d'envoi : connecte-toi d'abord avec ssh,"
      echo "puis relance cette commande dans la session ouverte."
      exit 1
    fi
    echo "Relais d'envoi : $SMTP_HOTE (port $SMTP_PORT)."
    if [ "$SMTP_HOTE" = smtp.gmail.com ]; then
      echo "Avec Gmail, il faut un « mot de passe d'application » (16 lettres), pas ton mot de passe habituel :"
      echo "  https://myaccount.google.com/apppasswords   (la validation en deux étapes doit être activée)"
    fi
    adresse=""; secret=""
    printf "Adresse d'envoi (exemple : prenom@gmail.com) : " > /dev/tty
    IFS= read -r adresse < /dev/tty
    adresse="$(printf '%s' "$adresse" | tr -d '[:space:]' | tr '[:upper:]' '[:lower:]')"
    case "$adresse" in *[!a-z0-9._%+@-]*|*@*@*|"") echo "Ce n'est pas une adresse de courriel."; exit 1;; *@*.*) ;; *) echo "Ce n'est pas une adresse de courriel."; exit 1;; esac
    printf "Mot de passe d'envoi (rien ne s'affiche pendant la saisie) : " > /dev/tty
    IFS= read -rs secret < /dev/tty
    echo > /dev/tty
    # Google affiche le mot de passe d'application par groupes de 4 : les espaces n'en font pas partie.
    [ "$SMTP_HOTE" = smtp.gmail.com ] && secret="$(printf '%s' "$secret" | tr -d '[:space:]')"
    case "$secret" in ""|*[\"\\\$\`]*|*$'\n'*) echo "Mot de passe vide, ou avec un guillemet, une barre oblique inverse ou un dollar : non pris en charge."; exit 1;; esac
    ( umask 077
      cat > "$COURRIEL" <<REGLAGES
# Réglages d'envoi des courriels des potes. Lisible par root seulement ; relu à chaque démarrage du service.
SMTP_HOTE=$SMTP_HOTE
SMTP_PORT=$SMTP_PORT
SMTP_SECURITE=$SMTP_SECURITE
SMTP_UTILISATEUR=$adresse
SMTP_MOT_DE_PASSE="$secret"
COURRIEL_DE=$adresse
REGLAGES
    )
    secret=""
  fi
  chmod 600 "$COURRIEL"
  destinataire="$(sed -n 's/^COURRIEL_DE=//p' "$COURRIEL" | head -1)"
  echo "Envoi d'un courriel d'essai à $destinataire…"
  if ( set -a; . "$COURRIEL"; NOM="$NOM"; "$NODE" "$BASE/depot/serveur/serveur.js" --essai-courriel "$destinataire" ); then
    echo "Regarde dans cette boîte : le message doit y être (peut-être dans les indésirables)."
  else
    mv "$COURRIEL" "$COURRIEL.refuse"
    echo "L'envoi a échoué : les réglages ne sont pas gardés. Vérifie l'adresse et le mot de passe"
    echo "(pour Gmail : un mot de passe d'application, validation en deux étapes activée), puis relance."
    exit 1
  fi
fi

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
Environment=HOST=$ECOUTE
Environment=INSCRIPTION=$INSCRIPTION
EnvironmentFile=-$COURRIEL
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
  curl -fsS "http://$ECOUTE:$PORT/api/etat" >/dev/null 2>&1 && break
  sleep 1
done
curl -fsS "http://$ECOUTE:$PORT/api/etat" >/dev/null || { echo "Le service ne répond pas. Voir : journalctl -u potes -n 40"; exit 1; }
echo "Le service répond sur $ECOUTE:$PORT."

dire "HTTPS"
https="non"
if [ -z "$DOMAINE" ]; then
  echo "Pas de DOMAINE donné : HTTPS non configuré."
else
  occupants="$( { ss -ltnpH 2>/dev/null || true; } | awk '$4 ~ /:(80|443)$/' | { grep -o '"[^"]*"' || true; } | tr -d '"' | sort -u | tr '\n' ' ')"
  if [ -n "$occupants" ] && [ "$occupants" != "caddy " ]; then
    echo "Les ports 80/443 sont déjà tenus par : $occupants"
    echo "Je ne touche pas à ce programme. Il faut lui ajouter une règle qui renvoie"
    echo "https://$DOMAINE vers http://127.0.0.1:$PORT (dis-moi lequel c'est, je te donne la règle)."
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
	reverse_proxy 127.0.0.1:$PORT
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
if [ "$INSCRIPTION" = courriel ]; then
  echo "Inscription : ouverte à tous, avec une adresse de courriel vérifiée par un code."
else
  echo "Inscription : sur invitation (codes créés par un administrateur dans l'appli)."
fi
echo "Sauvegarde : tout est dans $DONNEES."
