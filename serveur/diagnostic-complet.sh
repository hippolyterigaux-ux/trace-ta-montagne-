#!/usr/bin/env bash
# Diagnostic approfondi du serveur avant d'installer « les potes » : qui tient les ports 80/443
# (Traefik ?), comment il est lancé et ce qu'il sert. Ne modifie rien : il lit et affiche.
# N'affiche ni mot de passe, ni jeton, ni valeur de variable d'environnement (seulement leurs noms).
S=""; sudo -n true 2>/dev/null && S="sudo -n"
titre() { printf '\n== %s\n' "$*"; }
masque() { sed -E 's/((pass(word)?|token|secret|key|users|auth|credential|email)[A-Za-z0-9_.-]*"?[[:space:]]*[=:][[:space:]]*).*/\1(masqué)/I' | cut -c1-220; }

titre "Système"
. /etc/os-release 2>/dev/null; echo "${PRETTY_NAME:-inconnu} ; $(uname -m) ; allumé depuis $(uptime -s 2>/dev/null)"
free -m | awk 'NR==2{print $2" Mo de mémoire, "$7" Mo libres"}'; df -h / | awk 'NR==2{print $2" de disque, "$4" libres"}'
[ -n "$S" ] && echo "sudo sans mot de passe : oui" || echo "sudo sans mot de passe : NON (résultats partiels)"
echo "nom public : $(hostname -f 2>/dev/null)"

titre "Ports à l'écoute"
if command -v ss >/dev/null 2>&1; then
  $S ss -ltnpH 2>/dev/null | awk '{print $4, $NF}' | sed 's/users://' | sort -u | cut -c1-120
else
  echo "(commande ss absente : état des ports inconnu)"
fi

titre "Logiciels"
for c in node git caddy nginx apache2 docker traefik k3s kubectl; do
  if command -v "$c" >/dev/null 2>&1; then printf '%s : oui (%s)\n' "$c" "$("$c" --version 2>&1 | head -1 | cut -c1-60)"; else echo "$c : non"; fi
done

titre "Services actifs (web, conteneurs, potes)"
systemctl list-units --type=service --state=running --no-legend 2>/dev/null | awk '{print $1}' | grep -Ei 'caddy|nginx|apache|traefik|docker|containerd|k3s|potes|node|coolify|dokploy' || echo "aucun"
[ -d /opt/potes ] && echo "/opt/potes existe déjà" || echo "/opt/potes : absent"

titre "Processus Traefik"
if ps -C traefik >/dev/null 2>&1; then ps -C traefik -o pid,user,lstart,args 2>/dev/null | masque; else echo "aucun processus nommé traefik"; fi

titre "Panneaux d'hébergement connus"
for d in /data/coolify /etc/dokploy /captain /etc/easypanel /opt/n8n /root/n8n /home/ubuntu/n8n /var/lib/rancher/k3s; do $S test -e "$d" && echo "présent : $d"; done
echo "dossiers : $($S ls /opt /srv /home/ubuntu /root 2>/dev/null | tr '\n' ' ' | cut -c1-400)"

if command -v docker >/dev/null 2>&1; then
  D="$S docker"; docker ps >/dev/null 2>&1 && D="docker"
  titre "Docker : conteneurs (tous)"
  $D ps -a --format '{{.Names}} | {{.Image}} | {{.Status}} | {{.Ports}}' 2>&1 | cut -c1-200
  titre "Docker : réseaux et mode"
  echo "swarm : $($D info --format '{{.Swarm.LocalNodeState}}' 2>/dev/null)"
  for n in $($D network ls --format '{{.Name}}' 2>/dev/null); do
    echo "$n : $($D network inspect "$n" --format '{{.Driver}} {{range .IPAM.Config}}{{.Subnet}} passerelle {{.Gateway}} {{end}}' 2>/dev/null)"
  done
  [ "$($D info --format '{{.Swarm.LocalNodeState}}' 2>/dev/null)" = active ] && { echo "services swarm :"; $D service ls 2>&1 | cut -c1-160; }

  for c in $($D ps -a --format '{{.Names}}' 2>/dev/null); do
    titre "Conteneur $c"
    $D inspect "$c" --format 'créé {{.Created}} ; redémarrage {{.HostConfig.RestartPolicy.Name}} ; mode réseau {{.HostConfig.NetworkMode}} ; réseaux {{range $k,$v := .NetworkSettings.Networks}}{{$k}}={{$v.IPAddress}} {{end}}' 2>/dev/null | cut -c1-240
    $D inspect "$c" --format '{{range $k,$v := .Config.Labels}}{{$k}}={{$v}}{{"\n"}}{{end}}' 2>/dev/null \
      | grep -E '^(traefik\.|com\.docker\.compose\.(project|service|project\.working_dir|project\.config_files)=|coolify|dokploy)' \
      | grep -viE 'basicauth|users|password|secret|token|key' | cut -c1-220
    if $D inspect "$c" --format '{{.Config.Image}} {{.Name}}' 2>/dev/null | grep -qi traefik; then
      echo "-- arguments :"; $D inspect "$c" --format '{{range .Config.Entrypoint}}{{.}} {{end}}{{range .Config.Cmd}}{{"\n"}}{{.}}{{end}}' 2>/dev/null | masque
      echo "-- variables (noms seulement) : $($D inspect "$c" --format '{{range .Config.Env}}{{.}}{{"\n"}}{{end}}' 2>/dev/null | cut -d= -f1 | tr '\n' ' ')"
      echo "-- ports publiés : $($D inspect "$c" --format '{{range $p,$b := .HostConfig.PortBindings}}{{$p}}→{{range $b}}{{.HostIp}}:{{.HostPort}} {{end}}{{end}}' 2>/dev/null)"
      echo "-- montages :"; $D inspect "$c" --format '{{range .Mounts}}{{.Source}} -> {{.Destination}}{{"\n"}}{{end}}' 2>/dev/null
      for src in $($D inspect "$c" --format '{{range .Mounts}}{{.Source}}{{"\n"}}{{end}}' 2>/dev/null); do
        case "$src" in *docker.sock|"") continue;; esac
        if $S test -d "$src"; then
          echo "-- dossier $src :"; $S ls -la "$src" 2>/dev/null | cut -c1-120 | head -30
          fichiers="$($S find "$src" -maxdepth 2 -type f \( -name '*.yml' -o -name '*.yaml' -o -name '*.toml' \) 2>/dev/null | head -8)"
        else
          fichiers="$src"
        fi
        for f in $fichiers; do
          case "$f" in
            *acme*.json) echo "-- certificats déjà obtenus ($f) : $($S grep -o '"main": *"[^"]*"' "$f" 2>/dev/null | cut -d'"' -f4 | sort -u | tr '\n' ' ')";;
            *.yml|*.yaml|*.toml) echo "-- fichier $f :"; $S cat "$f" 2>/dev/null | grep -v '^[[:space:]]*$' | masque | head -70;;
          esac
        done
        $S test -d "$src" && for f in $($S find "$src" -maxdepth 2 -type f -name '*acme*.json' 2>/dev/null | head -3); do
          echo "-- certificats déjà obtenus ($f) : $($S grep -o '"main": *"[^"]*"' "$f" 2>/dev/null | cut -d'"' -f4 | sort -u | tr '\n' ' ')"
        done
      done
    fi
  done

  titre "Fichiers compose trouvés"
  $S find / -xdev -maxdepth 5 \( -path /proc -o -path /sys -o -path /var/lib/docker -o -path /snap -o -path /usr \) -prune -o -type f \( -name 'docker-compose*.y*ml' -o -name 'compose.y*ml' \) -print 2>/dev/null | head -15
fi

if command -v kubectl >/dev/null 2>&1 || command -v k3s >/dev/null 2>&1; then
  titre "Kubernetes"
  K="$S kubectl"; command -v kubectl >/dev/null 2>&1 || K="$S k3s kubectl"
  $K get ingress,ingressroute -A 2>&1 | cut -c1-200 | head -20
fi

titre "Routes connues de Traefik (si son interface locale répond)"
r="$(curl -s -m 3 http://127.0.0.1:8080/api/http/routers 2>/dev/null)"
if [ -n "$r" ]; then echo "$r" | grep -oE '"(rule|service|status|name)":"[^"]*"' | tr '\n' ' ' | sed 's/"name"/\n"name"/g' | cut -c1-220 | head -30; else echo "interface non joignable sur 127.0.0.1:8080"; fi

titre "Réponses locales"
echo "http://127.0.0.1/ : $(curl -s -m 5 -o /dev/null -w '%{http_code}' http://127.0.0.1/ 2>/dev/null)"
echo "http://127.0.0.1:8787/api/etat : $(curl -s -m 5 -o /dev/null -w '%{http_code}' http://127.0.0.1:8787/api/etat 2>/dev/null)"

titre "Pare-feu"
if command -v ufw >/dev/null 2>&1; then $S ufw status 2>&1 | head -15; else echo "ufw absent"; fi

titre "Fin du diagnostic"
