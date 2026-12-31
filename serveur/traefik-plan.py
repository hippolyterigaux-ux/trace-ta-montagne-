#!/usr/bin/env python3
"""Lit comment le Traefik de ce serveur est réglé (il tourne dans Docker) et dit comment lui
ajouter une route vers « les potes ». Ne modifie rien : il lit, puis affiche des lignes CLE=valeur.

  METHODE=fichier   Traefik surveille un dossier de règles : on y posera un fichier potes.yml.
  METHODE=relais    Traefik ne lit que les étiquettes Docker : on lancera un petit conteneur relais.
  METHODE=aucune    Cas non reconnu ; RAISON dit pourquoi.

Autres clés : CONTENEUR, RESEAU, PASSERELLE (adresse du serveur vue depuis Traefik), SOUS_RESEAU,
ENTREE (nom du point d'entrée du port 443), RESOLVEUR (nom du résolveur de certificats),
DOSSIER (dossier des règles, côté serveur).
"""
import json
import os
import re
import subprocess
import sys
from collections import Counter

DOCKER = os.environ.get('DOCKER', 'docker').split()


def docker(*args):
    return subprocess.run([*DOCKER, *args], capture_output=True, text=True).stdout


def finir(**cles):
    for k, v in cles.items():
        v = str(v)
        # Rien d'exotique ne sort d'ici : le script d'installation relit ces lignes.
        if k != 'RAISON' and not re.fullmatch(r'[A-Za-z0-9_.:/@-]*', v):
            print('METHODE=aucune')
            print(f'RAISON=valeur inattendue pour {k}')
            sys.exit(0)
        print(f'{k}={v}')
    sys.exit(0)


def aplatir(valeur, prefixe, sortie):
    """{'entryPoints': {'web': {'address': ':80'}}} -> {'entrypoints.web.address': ':80', ...}"""
    if prefixe:
        sortie.setdefault(prefixe, '')
    if isinstance(valeur, dict):
        for k, v in valeur.items():
            aplatir(v, f'{prefixe}.{k}'.lower().lstrip('.'), sortie)
    elif isinstance(valeur, list):
        sortie[prefixe] = ','.join(str(x) for x in valeur)
    elif valeur is not None:
        sortie[prefixe] = str(valeur)


def lire_fichier_statique(chemin):
    try:
        with open(chemin, 'rb') as f:
            brut = f.read()
    except OSError:
        return {}
    plat = {}
    try:
        if chemin.endswith('.toml'):
            import tomllib
            aplatir(tomllib.loads(brut.decode('utf8')), '', plat)
        else:
            import yaml
            aplatir(yaml.safe_load(brut) or {}, '', plat)
    except Exception:
        return {}
    return plat


def chemin_serveur(montages, chemin_conteneur):
    """Chemin, côté serveur, d'un chemin vu dans le conteneur (None s'il n'est pas monté)."""
    meilleur = None
    for m in montages:
        if m.get('Type') != 'bind':
            continue
        dest = m['Destination'].rstrip('/')
        c = chemin_conteneur.rstrip('/')
        if c == dest or c.startswith(dest + '/'):
            if meilleur is None or len(dest) > len(meilleur[0]):
                meilleur = (dest, m['Source'].rstrip('/') + c[len(dest):])
    return meilleur[1] if meilleur else None


def main():
    ids = docker('ps', '-q').split()
    if not ids:
        finir(METHODE='aucune', RAISON='aucun conteneur Docker en marche')
    conteneurs = json.loads(docker('inspect', *ids) or '[]')

    def publie_443(c):
        liaisons = c['HostConfig'].get('PortBindings') or {}
        return c['HostConfig'].get('NetworkMode') == 'host' or any(
            b.get('HostPort') == '443' for v in liaisons.values() for b in (v or []))

    traefiks = [c for c in conteneurs if 'traefik' in c['Config']['Image'].lower()]
    traefiks.sort(key=lambda c: not publie_443(c))
    if not traefiks:
        finir(METHODE='aucune', RAISON='aucun conteneur Traefik en marche')
    t = traefiks[0]
    nom = t['Name'].lstrip('/')

    # ----- Réglages de Traefik : arguments de la commande, puis fichier s'il y en a un -----
    reglages = {}
    for a in [*(t.get('Args') or []), *(t['Config'].get('Cmd') or [])]:
        m = re.fullmatch(r'--([A-Za-z0-9_.\-\[\]]+)(?:=(.*))?', a)
        if m:
            cle = m.group(1).lower()
            reglages[cle] = m.group(2) if m.group(2) is not None else 'true'
            morceaux = cle.split('.')
            for i in range(1, len(morceaux)):
                reglages.setdefault('.'.join(morceaux[:i]), '')
    montages = t.get('Mounts') or []
    candidats = [reglages['configfile']] if reglages.get('configfile') else [
        f'{d}/traefik.{e}' for d in ('/etc/traefik', '') for e in ('yml', 'yaml', 'toml')]
    for c in candidats:
        sur_serveur = chemin_serveur(montages, c)
        if sur_serveur and os.path.isfile(sur_serveur):
            for k, v in lire_fichier_statique(sur_serveur).items():
                reglages.setdefault(k, v)

    # ----- Ce que les routes déjà en place utilisent (étiquettes des autres conteneurs) -----
    entrees_vues, resolveurs_vus = Counter(), Counter()
    for c in conteneurs:
        for k, v in (c['Config'].get('Labels') or {}).items():
            k = k.lower()
            if re.fullmatch(r'traefik\.http\.routers\.[^.]+\.entrypoints', k):
                entrees_vues.update(x.strip() for x in v.split(',') if x.strip())
            elif re.fullmatch(r'traefik\.http\.routers\.[^.]+\.tls\.certresolver', k):
                resolveurs_vus[v.strip()] += 1

    # ----- Point d'entrée du port 443 -----
    entrees = [m.group(1) for k, v in reglages.items()
               for m in [re.fullmatch(r'entrypoints\.([^.]+)\.address', k)] if m and re.fullmatch(r'[^:]*:443(/tcp)?', v)]
    if not entrees:
        entrees = [e for e, _ in entrees_vues.most_common() if e in ('websecure', 'https')]
    if not entrees:
        finir(METHODE='aucune', CONTENEUR=nom, RAISON="point d'entrée du port 443 introuvable dans les réglages de Traefik")
    entree = entrees[0]

    # ----- Résolveur de certificats (Let's Encrypt) -----
    resolveurs = sorted({m.group(1) for k in reglages for m in [re.match(r'certificatesresolvers\.([^.]+)', k)] if m})
    directs = [r for r in resolveurs if any(
        f'certificatesresolvers.{r}.acme.{d}' in reglages for d in ('httpchallenge', 'tlschallenge'))]
    if directs:
        # Le plus utilisé par les routes en place, sinon le premier.
        resolveur = max(directs, key=lambda r: resolveurs_vus.get(r, 0))
    elif resolveurs:
        finir(METHODE='aucune', CONTENEUR=nom,
              RAISON="le Traefik en place n'obtient ses certificats que par DNS : il ne peut pas en obtenir pour ce nom")
    else:
        finir(METHODE='aucune', CONTENEUR=nom,
              RAISON="le Traefik en place n'a pas de certificats Let's Encrypt réglés : il faudrait modifier ses réglages")

    # ----- Comment Traefik joint ce serveur -----
    if t['HostConfig'].get('NetworkMode') == 'host':
        reseau, passerelle, sous_reseau = 'host', '127.0.0.1', ''
    else:
        reseaux = t['NetworkSettings'].get('Networks') or {}
        voulu = reglages.get('providers.docker.network')
        choix = [n for n in ([voulu] if voulu in reseaux else []) + list(reseaux) if reseaux[n].get('Gateway')]
        if not choix:
            finir(METHODE='aucune', CONTENEUR=nom, RAISON="réseau Docker de Traefik sans passerelle vers le serveur")
        reseau = choix[0]
        passerelle = reseaux[reseau]['Gateway']
        try:
            ipam = json.loads(docker('network', 'inspect', reseau))[0]['IPAM']['Config']
            sous_reseau = next((c['Subnet'] for c in ipam if c.get('Subnet') and ':' not in c['Subnet']), '')
        except Exception:
            sous_reseau = ''

    commun = dict(CONTENEUR=nom, RESEAU=reseau, PASSERELLE=passerelle, SOUS_RESEAU=sous_reseau,
                  ENTREE=entree, RESOLVEUR=resolveur)

    # ----- Méthode : un dossier de règles surveillé, sinon les étiquettes Docker -----
    dossier = reglages.get('providers.file.directory')
    if dossier and reglages.get('providers.file.watch', 'true').lower() != 'false':
        sur_serveur = chemin_serveur(montages, dossier)
        if sur_serveur and os.path.isdir(sur_serveur):
            finir(METHODE='fichier', DOSSIER=sur_serveur, **commun)
    if 'providers.docker' in reglages and reseau != 'host':
        finir(METHODE='relais', **commun)
    finir(METHODE='aucune', CONTENEUR=nom,
          RAISON="Traefik ne surveille ni dossier de règles ni étiquettes Docker utilisables")


if __name__ == '__main__':
    try:
        main()
    except SystemExit:
        raise
    except Exception as e:  # jamais de trace technique : le script d'installation affichera le diagnostic complet
        print('METHODE=aucune')
        print(f'RAISON=lecture des réglages de Traefik impossible ({type(e).__name__})')
