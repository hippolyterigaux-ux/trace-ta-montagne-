# Serveur des potes

Petit serveur pour un groupe d'amis qui partagent leurs sorties en montagne : comptes sur
invitation, sorties avec trace GPS et photos, commentaires, « chams », abonnements, liste « à faire ».
L'application du téléphone s'y connecte ; ce dépôt ne contient que le serveur.

- Un seul programme, **aucune dépendance à installer** : il suffit de Node.js 18 ou plus récent.
- Toutes les données sont de simples fichiers dans un seul dossier.
- La référence complète des adresses est dans [API.md](API.md).

## Lancer

```sh
node serveur.js
```

Le serveur écoute alors sur `http://127.0.0.1:8787` et range ses données dans `./donnees`.
Pour l'arrêter : `Ctrl+C` (il termine proprement les enregistrements en cours).

## Réglages (variables d'environnement)

| Variable | Valeur par défaut | Rôle |
|---|---|---|
| `PORT` | `8787` | Port d'écoute. |
| `HOST` | `127.0.0.1` | Adresse d'écoute. Garder `127.0.0.1` derrière Caddy (voir plus bas). |
| `DATA_DIR` | `./donnees` | Dossier des données. **Tout est là.** |
| `APP_DIR` | *(vide)* | Dossier de l'application web à servir (son `index.html` répond à `/`). Vide : le serveur ne sert que `/api`. |
| `ORIGINS` | *(vide)* | Adresses autorisées à appeler l'API depuis un autre site, séparées par des virgules. Exemple : `https://app.exemple.fr`. Inutile si l'application est servie par ce serveur (`APP_DIR`). |
| `NOM` | `Les potes` | Nom du groupe, affiché par l'application. |
| `PROXY` | *(vide)* | Mettre `1` **seulement** derrière un proxy comme Caddy, pour reconnaître la vraie adresse des visiteurs (limitation des essais de mot de passe). |
| `QUOTA_PHOTOS_MO` | `2000` | Place maximale pour les photos des sorties, en Mo. |

Exemple :

```sh
PORT=8787 DATA_DIR=/var/lib/potes NOM="Les potes du Mont-Blanc" PROXY=1 node serveur.js
```

Une valeur incorrecte empêche le démarrage, avec un message qui dit laquelle.

## Créer le premier administrateur

Au premier démarrage, le serveur affiche un **code administrateur** (4 groupes de 4 caractères) :

```
  CODE ADMINISTRATEUR (à usage unique) :   7KQ2-M9XD-4HTP-W3BA
```

Le même code est enregistré dans `DATA_DIR/code-admin.txt`. Dans l'application, choisissez
« Créer un compte » et saisissez ce code à la place d'un code d'invitation : ce compte devient
administrateur. Le code ne sert qu'une fois, puis le fichier est supprimé.
Tant qu'il n'a pas servi, il reste le même, même après un redémarrage.

Ensuite, l'administrateur crée des **codes d'invitation** depuis l'application et les donne à ses amis.
Personne ne peut s'inscrire sans code.

## Installer sur un serveur (systemd)

Copiez ce dossier dans `/opt/potes-serveur`, puis créez un utilisateur dédié :

```sh
sudo useradd --system --home /var/lib/potes --shell /usr/sbin/nologin potes
```

Fichier `/etc/systemd/system/potes.service` (adaptez `NOM`, et le chemin de `node` s'il est
différent : `which node`) :

```ini
[Unit]
Description=Serveur des potes (sorties en montagne)
After=network.target

[Service]
User=potes
Group=potes
WorkingDirectory=/opt/potes-serveur
ExecStart=/usr/bin/node /opt/potes-serveur/serveur.js
Environment=PORT=8787
Environment=HOST=127.0.0.1
Environment=DATA_DIR=/var/lib/potes
Environment=PROXY=1
Environment="NOM=Les potes"
# Environment=APP_DIR=/opt/potes-app
# Environment=ORIGINS=https://app.exemple.fr
StateDirectory=potes
StateDirectoryMode=0700
Restart=always
RestartSec=2
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ProtectHome=true

[Install]
WantedBy=multi-user.target
```

```sh
sudo systemctl daemon-reload
sudo systemctl enable --now potes
sudo journalctl -u potes -n 30        # le code administrateur s'affiche ici
sudo cat /var/lib/potes/code-admin.txt # …et il est aussi dans ce fichier
```

Ne lancez qu'**un seul** serveur à la fois sur un même dossier de données.

## HTTPS avec Caddy

Caddy obtient et renouvelle le certificat tout seul. Le nom de domaine doit déjà pointer vers le
serveur, et les ports 80 et 443 doivent être ouverts. Fichier `/etc/caddy/Caddyfile` :

```caddyfile
potes.exemple.fr {
	encode zstd gzip
	reverse_proxy 127.0.0.1:8787
}
```

```sh
sudo systemctl reload caddy
```

Avec Caddy devant, mettez `PROXY=1` (déjà fait dans le fichier systemd ci-dessus) et gardez
`HOST=127.0.0.1` : le serveur n'est alors joignable que par Caddy.
Sans proxy devant, ne mettez **pas** `PROXY=1`.

### Le serveur héberge déjà d'autres sites

Si un autre programme tient déjà les ports 80 et 443 (Traefik, nginx, Coolify, Dokploy…),
`installer.sh` ne l'arrête pas et n'installe pas Caddy : il lance seulement le service et dit qui
tient les ports. Il reste à ajouter **dans ce programme** une règle qui envoie
`https://<domaine>` vers `http://127.0.0.1:8787`, avec un certificat valide (Let's Encrypt) :
sans HTTPS reconnu, l'appli ne peut ni se localiser ni s'installer sur l'écran d'accueil.

Si ce programme tourne dans Docker, il ne voit pas le `127.0.0.1` du serveur. Relancez alors
l'installation avec l'adresse du pont Docker (`ip -4 addr show docker0`, souvent `172.17.0.1`) :

```sh
curl -fsSL …/installer.sh | sudo HOTE=172.17.0.1 DOMAINE=mon-serveur.exemple.fr bash
```

Cette adresse n'est pas joignable depuis Internet. Ne mettez jamais `0.0.0.0` : avec `PROXY=1`,
le service ferait confiance aux en-têtes de n'importe quel visiteur.

N'activez pas le journal des visites de Caddy (directive `log`) : les adresses des photos peuvent
contenir le jeton de connexion du membre.

## Sauvegarde

**Le dossier `DATA_DIR` contient tout** : comptes, sorties, traces, photos. Le sauvegarder, c'est tout sauvegarder.

```sh
sudo tar -czf potes-$(date +%F).tar.gz -C /var/lib potes
```

La copie peut se faire pendant que le serveur tourne. Pour restaurer : arrêtez le serveur
(`sudo systemctl stop potes`), remettez le dossier en place, redémarrez.

Contenu du dossier :

| Élément | Contenu |
|---|---|
| `base.json` | Comptes, sessions, invitations, sorties (sans les traces), commentaires, signalements. |
| `traces/` | Une trace GPS par sortie. |
| `photos/` | Les photos, un sous-dossier par sortie. |
| `avatars/` | Les photos de profil. |
| `code-admin.txt` | Le code du premier administrateur, tant qu'il n'a pas servi. |
| `orphelins/` | Fichiers que le serveur a trouvés sans sortie correspondante au démarrage. Il ne les supprime jamais lui-même ; vous pouvez vider ce dossier. |

Si `base.json` est abîmé, le serveur **refuse de démarrer** plutôt que de repartir à vide :
restaurez alors la dernière sauvegarde.

## Mot de passe oublié

Un administrateur peut, depuis l'application, donner un mot de passe temporaire à un membre.
Gardez toujours **au moins deux administrateurs** : si le seul administrateur perd son mot de
passe, il n'y a pas de bouton de secours dans l'application.

Dépannage dans ce cas (à faire sur le serveur) : arrêtez le service, faites une copie de
`base.json`, puis dans `base.json` remplacez `"role":"admin"` par `"role":"membre"` pour ce compte
et redémarrez. Comme il n'y a plus d'administrateur, le serveur affiche un nouveau code
administrateur : créez avec lui un nouveau compte, qui pourra redonner un mot de passe à l'ancien.

## Tests

```sh
node --test
```

Les tests lancent de vrais serveurs sur des ports libres, avec des dossiers temporaires. Ils ne touchent
pas à vos données.
