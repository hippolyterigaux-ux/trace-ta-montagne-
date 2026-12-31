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
#      installe Caddy pour le HTTPS ;
#   6. si ces ports sont tenus par un Traefik dans Docker, lui AJOUTE une route vers les potes (un
#      fichier de règles, ou un petit conteneur relais), vérifie que l'adresse répond, et retire
#      tout s'il n'y arrive pas. Les routes et réglages existants de Traefik ne sont pas touchés.
#      Tout autre cas : il ne touche à rien et affiche un diagnostic.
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
ECOUTE_VOULUE="${ECOUTE:-}"     # adresse d'écoute imposée ; vide : 127.0.0.1, ou celle qui convient au Traefik en place
ECOUTE="${ECOUTE:-127.0.0.1}"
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
  INSCRIPTION="$( { sed -n 's/^Environment=INSCRIPTION=//p' "$UNITES/potes.service" 2>/dev/null || true; } | head -1)"
  INSCRIPTION="${INSCRIPTION:-invitation}"
fi
case "$INSCRIPTION" in invitation|courriel) ;; *) echo "INSCRIPTION : invitation ou courriel."; exit 1;; esac

dire "Logiciels nécessaires"
besoin=""
for c in git rsync curl; do command -v "$c" >/dev/null 2>&1 || besoin="$besoin $c"; done
if [ -n "$besoin" ]; then
  command -v apt-get >/dev/null 2>&1 || { echo "Il manque :$besoin (et ce système n'a pas apt-get)."; exit 1; }
  DEBIAN_FRONTEND=noninteractive apt-get update -qq
  # shellcheck disable=SC2086
  DEBIAN_FRONTEND=noninteractive apt-get install -y -qq $besoin
fi
# Node.js 18 ou plus récent : celui du système s'il convient, sinon la version officielle, rangée
# dans /opt/potes/node (le système n'est pas modifié ; certaines versions d'Ubuntu en fournissent un trop ancien).
node_convient() { [ -x "$1" ] && [ "$("$1" -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)" -ge 18 ]; }
NODE="$(command -v node || true)"
if ! node_convient "$NODE"; then
  NODE="$BASE/node/bin/node"
  if ! node_convient "$NODE"; then
    case "$(uname -m)" in
      x86_64) arch=x64;; aarch64|arm64) arch=arm64;;
      *) echo "Node.js manque, et je ne sais pas l'installer sur ce processeur ($(uname -m))."; exit 1;;
    esac
    echo "Node.js absent ou trop ancien : téléchargement de la version officielle dans $BASE/node…"
    tmp="$(mktemp -d)"
    curl -fsSL "https://nodejs.org/dist/latest-v22.x/SHASUMS256.txt" -o "$tmp/sommes"
    archive="$(awk -v fin="-linux-$arch.tar.gz" 'substr($2, length($2) - length(fin) + 1) == fin {print $2; exit}' "$tmp/sommes")"
    [ -n "$archive" ] || { echo "Version de Node.js introuvable pour ce processeur."; exit 1; }
    curl -fsSL "https://nodejs.org/dist/latest-v22.x/$archive" -o "$tmp/$archive"
    # L'archive doit correspondre à l'empreinte publiée par Node.js.
    ( cd "$tmp" && grep " $archive\$" sommes | sha256sum -c --quiet - ) || { echo "Archive de Node.js abîmée : rien n'est installé."; exit 1; }
    rm -rf "$BASE/node"; mkdir -p "$BASE/node"
    tar -xzf "$tmp/$archive" -C "$BASE/node" --strip-components=1
    rm -rf "$tmp"
    node_convient "$NODE" || { echo "Node.js ne démarre pas sur ce serveur."; exit 1; }
  fi
fi
echo "Node.js $("$NODE" -v) ($NODE), git $(git --version | awk '{print $3}')"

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

# ---------- HTTPS : qui tient les ports 80 et 443 ? (lecture seule ; la suite s'y adapte) ----------
voie="aucune"; occupants=""
T_METHODE=""; T_RAISON=""; T_CONTENEUR=""; T_RESEAU=""; T_PASSERELLE=""; T_SOUS_RESEAU=""; T_ENTREE=""; T_RESOLVEUR=""; T_DOSSIER=""; T_PAREFEU=""
if [ -n "$DOMAINE" ]; then
  occupants="$( { ss -ltnpH 2>/dev/null || true; } | awk '$4 ~ /:(80|443)$/' | { grep -o '"[^"]*"' || true; } | tr -d '"' | sort -u | tr '\n' ' ')"
  # Un port publié par Docker n'a pas toujours de programme à l'écoute visible : on le demande aussi à Docker.
  if command -v docker >/dev/null 2>&1 && docker ps --format '{{.Ports}}' 2>/dev/null | grep -Eq ':(80|443)->'; then
    case "$occupants" in *docker*) ;; *) occupants="${occupants}docker ";; esac
  fi
  if [ -z "$occupants" ] || [ "$occupants" = "caddy " ]; then
    voie="caddy"
  elif command -v docker >/dev/null 2>&1 && command -v python3 >/dev/null 2>&1; then
    dire "Ports 80/443 déjà tenus par : $occupants: lecture des réglages de Traefik"
    while IFS='=' read -r cle valeur; do
      case "$cle" in
        METHODE) T_METHODE="$valeur";; RAISON) T_RAISON="$valeur";; CONTENEUR) T_CONTENEUR="$valeur";;
        RESEAU) T_RESEAU="$valeur";; PASSERELLE) T_PASSERELLE="$valeur";; SOUS_RESEAU) T_SOUS_RESEAU="$valeur";;
        ENTREE) T_ENTREE="$valeur";; RESOLVEUR) T_RESOLVEUR="$valeur";; DOSSIER) T_DOSSIER="$valeur";;
      esac
    done < <(python3 "$BASE/depot/serveur/traefik-plan.py" 2>/dev/null || true)
    if [ "$T_METHODE" = fichier ] || [ "$T_METHODE" = relais ]; then
      voie="traefik"
      echo "Traefik trouvé (conteneur $T_CONTENEUR) : entrée $T_ENTREE, certificats « $T_RESOLVEUR », méthode « $T_METHODE »."
      # Traefik, dans son conteneur, ne voit pas 127.0.0.1 du serveur : le service écoute sur
      # l'adresse du serveur dans le réseau Docker de Traefik (injoignable depuis Internet).
      [ -z "$ECOUTE_VOULUE" ] && ECOUTE="$T_PASSERELLE"
    else
      echo "Branchement automatique impossible : ${T_RAISON:-cas non reconnu}."
    fi
  fi
fi

# Demande l'adresse d'envoi et son mot de passe, les enregistre et envoie un courriel d'essai.
# Renvoie 1 (sans rien garder) si ce n'est pas possible maintenant : l'appli s'installe alors
# « sur invitation », et relancer la même commande plus tard suffit.
courriel_reporte=""
regler_courriels() {
  local adresse="" secret="" destinataire
  mkdir -p "$REGLAGES"; chmod 700 "$REGLAGES"
  if [ -s "$COURRIEL" ] && [ -z "${SMTP_REFAIRE:-}" ]; then
    echo "Réglages d'envoi déjà enregistrés dans $COURRIEL (SMTP_REFAIRE=1 pour les redemander)."
  else
    if ! { : < /dev/tty; } 2>/dev/null; then
      echo "Il faut un terminal pour saisir le mot de passe d'envoi (ssh -t, ou la commande lancée après « ssh »)."
      return 1
    fi
    echo "Relais d'envoi : $SMTP_HOTE (port $SMTP_PORT)."
    if [ "$SMTP_HOTE" = smtp.gmail.com ]; then
      echo "Avec Gmail, il faut un « mot de passe d'application » (16 lettres), pas ton mot de passe habituel :"
      echo "  https://myaccount.google.com/apppasswords   (la validation en deux étapes doit être activée)"
      echo "Pas encore prêt ? Appuie sur Entrée sans rien écrire : l'appli s'installe quand même."
    fi
    printf "Adresse d'envoi (exemple : prenom@gmail.com) : " > /dev/tty
    IFS= read -r adresse < /dev/tty || true
    adresse="$(printf '%s' "$adresse" | tr -d '[:space:]' | tr '[:upper:]' '[:lower:]')"
    [ -n "$adresse" ] || { echo "Pas d'adresse donnée."; return 1; }
    case "$adresse" in
      *[!a-z0-9._%+@-]*|*@*@*) echo "« $adresse » n'est pas une adresse de courriel."; return 1;;
      *@*.*) ;;
      *) echo "« $adresse » n'est pas une adresse de courriel."; return 1;;
    esac
    printf "Mot de passe d'envoi (rien ne s'affiche pendant la saisie) : " > /dev/tty
    IFS= read -rs secret < /dev/tty || true
    echo > /dev/tty
    # Google affiche le mot de passe d'application par groupes de 4 : les espaces n'en font pas partie.
    [ "$SMTP_HOTE" = smtp.gmail.com ] && secret="$(printf '%s' "$secret" | tr -d '[:space:]')"
    case "$secret" in
      "") echo "Pas de mot de passe donné."; return 1;;
      *[\"\\\$\`]*|*$'\n'*) echo "Mot de passe avec un guillemet, une barre oblique inverse ou un dollar : non pris en charge."; return 1;;
    esac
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
    rm -f "$COURRIEL"
    echo "L'envoi a échoué : ces réglages ne sont pas gardés. Vérifie l'adresse et le mot de passe"
    echo "(pour Gmail : un mot de passe d'application, validation en deux étapes activée)."
    return 1
  fi
}
if [ "$INSCRIPTION" = courriel ]; then
  dire "Courriels (inscription ouverte, adresse vérifiée par un code)"
  if ! regler_courriels; then
    INSCRIPTION=invitation; courriel_reporte=oui
    echo "L'appli s'installe « sur invitation » pour l'instant. Relance la même commande quand le mot de"
    echo "passe d'envoi sera prêt : rien ne sera perdu, et l'inscription par courriel s'ouvrira."
  fi
fi

dire "Service"
cat > "$UNITES/potes.service" <<UNITE
[Unit]
Description=Les potes (sorties en montagne)
After=network.target docker.service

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

# ---------- Branchement sur un Traefik déjà en place (voir traefik-plan.py) ----------
# On AJOUTE une route ; rien de ce que Traefik sert déjà n'est modifié.
REGLE_PAREFEU=""
brancher_traefik() {
  if [ "$T_PASSERELLE" != 127.0.0.1 ] && [ -n "$T_SOUS_RESEAU" ] && command -v ufw >/dev/null 2>&1 \
     && ufw status 2>/dev/null | grep -q '^Status: active'; then
    # Pare-feu actif : il bloquerait Traefik (dans son réseau Docker) vers le service. On n'ouvre que ce chemin-là.
    REGLE_PAREFEU="from $T_SOUS_RESEAU to $T_PASSERELLE port $PORT proto tcp"
    # shellcheck disable=SC2086
    ufw allow $REGLE_PAREFEU >/dev/null
    echo "Pare-feu : accès au port $PORT ouvert pour le réseau Docker de Traefik seulement ($T_SOUS_RESEAU)."
  fi
  if [ "$T_METHODE" = fichier ]; then
    cat > "$T_DOSSIER/potes.yml" <<REGLE
# Route vers « les potes », posée par serveur/installer.sh. Supprimer ce fichier retire la route.
http:
  routers:
    potes:
      rule: "Host(\`$DOMAINE\`)"
      entryPoints:
        - $T_ENTREE
      service: potes
      tls:
        certResolver: $T_RESOLVEUR
  services:
    potes:
      loadBalancer:
        servers:
          - url: "http://$T_PASSERELLE:$PORT"
REGLE
    echo "Route ajoutée : $T_DOSSIER/potes.yml"
  else
    docker rm -f potes-relais >/dev/null 2>&1 || true
    docker run -d --name potes-relais --restart unless-stopped --network "$T_RESEAU" \
      --label traefik.enable=true \
      --label "traefik.http.routers.potes.rule=Host(\`$DOMAINE\`)" \
      --label "traefik.http.routers.potes.entrypoints=$T_ENTREE" \
      --label traefik.http.routers.potes.tls=true \
      --label "traefik.http.routers.potes.tls.certresolver=$T_RESOLVEUR" \
      --label "traefik.http.services.potes.loadbalancer.server.port=$PORT" \
      --label "traefik.docker.network=$T_RESEAU" \
      alpine/socat "TCP-LISTEN:$PORT,fork,reuseaddr" "TCP:$T_PASSERELLE:$PORT" >/dev/null
    echo "Route ajoutée : conteneur relais « potes-relais » dans le réseau Docker $T_RESEAU."
  fi
}
debrancher_traefik() {
  if [ "$T_METHODE" = fichier ]; then rm -f "$T_DOSSIER/potes.yml"; else docker rm -f potes-relais >/dev/null 2>&1 || true; fi
  # shellcheck disable=SC2086
  [ -z "$REGLE_PAREFEU" ] || ufw delete allow $REGLE_PAREFEU >/dev/null 2>&1 || true
  if [ -z "$ECOUTE_VOULUE" ] && [ "$ECOUTE" != 127.0.0.1 ]; then
    sed -i 's/^Environment=HOST=.*/Environment=HOST=127.0.0.1/' "$UNITES/potes.service"
    systemctl daemon-reload; systemctl restart potes.service
  fi
}
# L'adresse publique répond-elle ?  0 : oui, certificat valable.  1 : la route marche, pas encore le certificat.  2 : rien.
verifier_https() {
  local i
  for i in $(seq 1 "${ATTENTE_HTTPS:-45}"); do
    curl -fsS -m 8 --resolve "$DOMAINE:443:127.0.0.1" "https://$DOMAINE/api/etat" 2>/dev/null | grep -q '"ok":true' && return 0
    sleep 2
  done
  # Dernier regard sans vérifier le certificat, seulement pour distinguer « pas de route » de « pas encore de certificat ».
  curl -fsSk -m 8 --resolve "$DOMAINE:443:127.0.0.1" "https://$DOMAINE/api/etat" 2>/dev/null | grep -q '"ok":true' && return 1
  return 2
}

dire "HTTPS"
https="non"
if [ -z "$DOMAINE" ]; then
  echo "Pas de DOMAINE donné : HTTPS non configuré."
elif [ "$voie" = traefik ]; then
  brancher_traefik
  echo "Attente de la réponse de https://$DOMAINE (le certificat peut demander une minute)…"
  etat=0; verifier_https || etat=$?
  # En essai (RACINE), il n'y a pas de vrai nom de domaine : la route suffit.
  [ "$etat" = 1 ] && [ -n "$RACINE" ] && etat=0
  if [ "$etat" = 0 ]; then
    https="oui"
    echo "https://$DOMAINE répond, avec un certificat valable."
  elif [ "$etat" = 1 ]; then
    https="certificat"
    echo "La route fonctionne, mais Traefik n'a pas encore de certificat valable pour $DOMAINE."
    echo "Ce que dit Traefik à ce sujet :"
    docker logs --since 10m "$T_CONTENEUR" 2>&1 | grep -iE 'acme|certificate|challenge' | tail -6 | cut -c1-300 || true
  else
    echo "L'adresse ne répond pas à travers Traefik : je retire la route, le serveur est remis comme avant."
    debrancher_traefik
    bash "$BASE/depot/serveur/diagnostic-complet.sh" 2>&1 || true
  fi
elif [ "$voie" = caddy ]; then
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
	reverse_proxy $ECOUTE:$PORT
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
else
  echo "Les ports 80/443 sont déjà tenus par : $occupants"
  echo "Je ne touche pas à ce programme${T_RAISON:+ ($T_RAISON)}. Voici l'état du serveur, à transmettre :"
  bash "$BASE/depot/serveur/diagnostic-complet.sh" 2>&1 || true
fi

dire "Terminé"
case "$https" in
  oui) echo "Adresse de l'appli : https://$DOMAINE";;
  certificat) echo "Adresse de l'appli : https://$DOMAINE (certificat pas encore valable : voir plus haut).";;
  *) echo "Le service tourne, mais n'est pas encore joignable de l'extérieur en HTTPS.";;
esac
if [ -f "$DONNEES/code-admin.txt" ]; then
  echo "Code administrateur (à usage unique, pour créer ton compte) : $(tr -d '\n' < "$DONNEES/code-admin.txt" | awk '{print $NF}')"
else
  echo "Un administrateur existe déjà (pas de nouveau code)."
fi
if [ "$INSCRIPTION" = courriel ]; then
  echo "Inscription : ouverte à tous, avec une adresse de courriel vérifiée par un code."
elif [ -n "$courriel_reporte" ]; then
  echo "Inscription : sur invitation POUR L'INSTANT (les courriels ne sont pas encore réglés : relancer la commande)."
else
  echo "Inscription : sur invitation (codes créés par un administrateur dans l'appli)."
fi
echo "Sauvegarde : tout est dans $DONNEES."
