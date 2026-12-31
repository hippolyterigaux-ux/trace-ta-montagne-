# Serveur des potes

Petit serveur pour partager ses sorties en montagne : comptes sur invitation ou ouverts à tous
avec une adresse de courriel vérifiée, sorties avec trace GPS et photos, commentaires, « chams »,
abonnements, liste « à faire ».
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
| `INSCRIPTION` | `invitation` | `invitation` : il faut un code donné par un administrateur. `courriel` : ouvert à tous, adresse vérifiée par un code (voir plus bas). |
| `SMTP_HOTE` | *(vide)* | Relais d'envoi des courriels, par exemple `smtp.gmail.com`. Obligatoire avec `INSCRIPTION=courriel`. |
| `SMTP_PORT` | `465` | `465` (connexion chiffrée d'emblée) ou `587` (STARTTLS). |
| `SMTP_UTILISATEUR`, `SMTP_MOT_DE_PASSE` | *(vide)* | Identifiants du relais. À ranger dans un fichier lisible par root seulement (voir plus bas), jamais dans le fichier du service. |
| `COURRIEL_DE` | `SMTP_UTILISATEUR` | Adresse d'expédition. |
| `COURRIEL_NOM` | `NOM` | Nom affiché de l'expéditeur. |
| `SMTP_SECURITE` | selon le port | `tls`, `starttls`, ou `aucune` (permis seulement vers `localhost`). |
| `COURRIELS_PAR_JOUR` | `300` | Plafond quotidien de courriels envoyés (Gmail en accepte environ 500 par jour). |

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

## Inscription ouverte à tous, par courriel

Avec `INSCRIPTION=courriel`, n'importe qui peut créer un compte : il donne son adresse, reçoit un
code à 6 chiffres (valable 15 minutes), le saisit avec son identifiant et son mot de passe. La même
adresse sert ensuite à se connecter et à retrouver un mot de passe oublié. Les invitations restent
utilisables, et le premier administrateur se crée toujours avec le code administrateur (saisi en
plus du code reçu par courriel).

Le serveur n'envoie pas les courriels lui-même : il les confie à un relais (SMTP), comme le ferait
un logiciel de messagerie. Le plus simple est un compte Gmail :

1. activer la validation en deux étapes du compte Google ;
2. créer un « mot de passe d'application » sur <https://myaccount.google.com/apppasswords> ;
3. donner l'adresse et ce mot de passe au script d'installation, qui les range dans
   `/etc/potes/courriel.env` (lisible par root seulement) :

```sh
curl -fsSL https://raw.githubusercontent.com/hippolyterigaux-ux/trace-ta-montagne-/potes/serveur/installer.sh \
  | sudo DOMAINE=mon-serveur.exemple.fr NOM="Les potes" INSCRIPTION=courriel bash
```

Vérifier les réglages à la main (envoie un message d'essai, sans démarrer le serveur) :

```sh
sudo sh -c 'set -a; . /etc/potes/courriel.env; node /opt/potes/depot/serveur/serveur.js --essai-courriel moi@exemple.fr'
```

Ce qui protège un serveur ouvert : une adresse ne peut avoir qu'un compte ; les demandes de code sont
limitées (5 en 15 minutes par adresse et par appareil, 300 courriels par jour en tout) ; les codes
ne sont ni enregistrés sur le disque ni écrits dans le journal ; les administrateurs voient l'adresse
de chaque compte et peuvent le désactiver ; les membres peuvent signaler une sortie.
Sans réglages d'envoi, le serveur refuse de démarrer en mode `courriel`.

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

N'activez pas le journal des visites de Caddy (directive `log`) : les adresses des photos peuvent
contenir le jeton de connexion du membre.

## Si un Traefik tient déjà les ports 80 et 443

Le script d'installation (`installer.sh`) n'installe alors pas Caddy. Si ce Traefik tourne dans
Docker et sait déjà obtenir des certificats Let's Encrypt, le script lui **ajoute** une route, sans
toucher à ce qu'il sert déjà :

- Traefik surveille un dossier de règles (Coolify, Dokploy…) : un fichier `potes.yml` y est posé ;
- sinon, Traefik lit les étiquettes Docker : un petit conteneur relais `potes-relais` est lancé
  dans son réseau.

Le serveur des potes écoute alors sur l'adresse du serveur dans le réseau Docker de Traefik
(par exemple `172.18.0.1`), injoignable depuis Internet. Le script vérifie que l'adresse publique
répond ; sinon il retire la route, remet l'écoute sur `127.0.0.1` et affiche un diagnostic
(`diagnostic-complet.sh`, lecture seule). Pour retirer la route à la main : supprimer `potes.yml`,
ou `sudo docker rm -f potes-relais`.

Dans les autres cas (Traefik sans Let's Encrypt, nginx, Apache…), le script ne touche à rien et
affiche le même diagnostic.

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
