---
title: Installation
description: Déployer Galadriel et Syncthing avec docker compose
sidebar_position: 1
---

# Installation

## Docker compose

Le `docker-compose.yml` du dépôt lance trois services : Galadriel (API + interface sur le port 8000), sa
[console](comptes.md#console) de gestion des instances (même image, port 8010) et Syncthing (réception des scans depuis le
téléphone, administration sur le port 8384).

```bash
cp .env.example .env
docker compose build
# le gestionnaire du serveur (mot de passe temporaire affiché une fois)
docker compose run --rm console python -m app.console create-manager mathieu
docker compose up -d console
# pas d'instance par défaut : créer la première et son propriétaire sur http://<serveur>:8010,
# renseigner GALADRIEL_INSTANCE=<id> dans .env, puis
docker compose up -d
```

**Le port 8010 reste sur le réseau local** : ne jamais le publier derrière le proxy inverse, qui n'expose que le 8000.

Un seul volume, `./data:/data`, la racine des données (`GALADRIEL_DATA`) :

| Dossier | Contenu |
|---|---|
| `console/` | Base commune `core.db` : registre des instances, comptes, sessions, gestionnaires et journal de la console |
| `shared/geonames/` | Lieux GeoNames, communs à toutes les instances |
| `instances/<id>/inbox/` | Boîte d'arrivée : scans reçus par Syncthing. Les fichiers en sont déplacés vers l'atelier à l'ouverture d'un lot, jamais modifiés |
| `instances/<id>/library/` | Bibliothèque de photos ; destination des JPEG exportés et référence de la consultation |
| `instances/<id>/atelier/` | [Atelier d'import](atelier.md) : lots ouverts, JSON par photo, `plan.json` |
| `instances/<id>/archive/` | Originaux, RAW et JSON après export |
| `instances/<id>/state/` | Base de l'instance (`galadriel.db`), miniatures (`thumbs/`, ~4 Go pour 48 000 photos), aperçus, sauvegardes JSON (`backups/`) |

Syncthing reçoit dans `instances/${GALADRIEL_INSTANCE}/inbox`. Les comptes suivants se créent dans l'application, voir
[Comptes](comptes.md#console) ; un mot de passe de propriétaire perdu se remplace
depuis la console, celui d'un gestionnaire par
`docker compose exec console python -m app.console reset-manager <identifiant>`.

Les migrations des trois bases sont appliquées au démarrage du conteneur. L'indexation de la bibliothèque se lance à la
demande : `docker compose exec galadriel python -m app.library scan` (voir [Bibliothèque et scan](bibliotheque.md)).

## Unraid

Pour tester avec la base complète de photos, le dépôt fournit `compose.unraid.yml`, qui utilise l'image publiée sur Docker
Hub (`mathmath350/galadriel`) au lieu de la construire.

1. Sur Unraid, créer le dossier du compose (par défaut `/mnt/user/appdata/galadriel`), y copier `compose.unraid.yml`
   sous le nom `docker-compose.yml`, et un `.env` à côté (`GALADRIEL_DATA_DIR`, `GALADRIEL_INSTANCE`, `PUID`, `PGID`,
   port : voir les commentaires du fichier).
2. Créer le gestionnaire (`docker compose run --rm console python -m app.console create-manager <identifiant>`), lancer la
   console (`docker compose up -d console`, port `GALADRIEL_CONSOLE_PORT`, 8010 par défaut), y créer l'instance, puis
   renseigner `GALADRIEL_INSTANCE=<id>` dans le `.env`.
3. **Ne déposer dans `instances/<id>/library/` qu'une copie de la base de photos.** L'application écrit dans la
   bibliothèque (tags, dates, renommages, exports) : on ne teste pas sur l'original.
4. Depuis le poste de dev, après une [release dev](developpement.md#release) : `make publish`. Il épingle l'image par son
   empreinte dans le compose du serveur, la récupère et relance la stack.
5. Premier scan : `docker compose exec galadriel python -m app.library scan`.

Le conteneur tourne avec l'utilisateur d'Unraid (`99:100`, `nobody:users`), sans capacité Linux et avec un système de
fichiers en lecture seule : les fichiers créés dans les partages restent à l'utilisateur d'Unraid. La racine des données
(`GALADRIEL_DATA_DIR`) doit être **accessible en écriture** à cet utilisateur.

## Téléphone

Sur Android, installer **Syncthing-Fork** et partager le dossier de scans vers la boîte d'arrivée de l'instance
(`data/instances/<id>/inbox`). Les
fichiers apparaissent dans la file de l'interface dès qu'ils sont synchronisés. Le dossier doit être en **Envoi seul**
sur le téléphone et en **Réception seule** sur le serveur : l'ouverture d'un lot déplace les fichiers hors de la boîte
d'arrivée, ce qu'un partage dans les deux sens propagerait au téléphone (suppression).

## Prérequis hors Docker

Python ≥ 3.11, Node.js ≥ 22, `exiftool` (`sudo apt install libimage-exiftool-perl`), GNU Make. Voir
[Développement](developpement.md).
