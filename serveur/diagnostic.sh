#!/usr/bin/env bash
# État du serveur avant d'installer « les potes ». Ne modifie rien : il lit et affiche.
#   curl -fsSL https://raw.githubusercontent.com/hippolyterigaux-ux/trace-ta-montagne-/potes/serveur/diagnostic.sh | bash
# Aucun mot de passe, aucune clé n'est affiché.
echo "== Système"; . /etc/os-release 2>/dev/null; echo "${PRETTY_NAME:-inconnu} ; $(uname -m)"
echo "== Mémoire et disque"; free -m | awk 'NR==2{print $2" Mo de mémoire, "$7" Mo libres"}'; df -h / | awk 'NR==2{print $2" de disque, "$4" libres"}'
echo "== Ports web (80 et 443)"
if command -v ss >/dev/null; then
  sudo -n true 2>/dev/null && S="sudo ss" || S="ss"
  $S -ltnpH 2>/dev/null | awk '$4 ~ /:(80|443|8787)$/ {print $4, $NF}' | sed 's/users://' | sort -u
  [ -z "$($S -ltnH 2>/dev/null | awk '$4 ~ /:(80|443)$/')" ] && echo "libres"
else
  echo "(commande ss absente : état des ports inconnu)"
fi
echo "== Logiciels déjà là"
for c in node git caddy nginx apache2 docker traefik; do
  if command -v "$c" >/dev/null 2>&1; then printf '%s : oui (%s)\n' "$c" "$("$c" --version 2>&1 | head -1 | cut -c1-60)"; else echo "$c : non"; fi
done
if command -v docker >/dev/null 2>&1; then echo "== Conteneurs"; (docker ps --format '{{.Names}}  {{.Image}}  {{.Ports}}' 2>/dev/null || sudo -n docker ps --format '{{.Names}}  {{.Image}}  {{.Ports}}' 2>/dev/null || echo "(liste non lisible sans droits)") | cut -c1-150; fi
echo "== Services web actifs"; systemctl list-units --type=service --state=running --no-legend 2>/dev/null | awk '{print $1}' | grep -Ei 'caddy|nginx|apache|traefik|docker|potes|node' || echo "aucun"
echo "== Nom public"; hostname -f 2>/dev/null
echo "== Fin"
