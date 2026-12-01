---
title: Installation
description: Déployer Galadriel et Syncthing avec docker compose
sidebar_position: 1
---

# Installation

## Docker compose

Le `docker-compose.yml` du dépôt lance deux services : Galadriel (API + interface sur le port 8000) et Syncthing
(réception des scans depuis le téléphone, administration sur le port 8384).

```bash
cp .env.example .env
docker compose up -d --build
```

| Volume | Contenu |
|---|---|
| `./data/inbox:/data/inbox` | Boîte d'arrivée : scans reçus par Syncthing. Les fichiers en sont déplacés vers l'atelier à l'ouverture d'un lot, jamais modifiés |
| `./data/state:/data/state` | Base SQLite (`galadriel.db`), miniatures (`thumbs/`, ~4 Go pour 48 000 photos), aperçus, sauvegardes JSON (`backups/`) |
| `./data/library:/data/library` | Bibliothèque de photos ; destination des JPEG exportés et référence de la consultation |
| `./data/atelier:/data/atelier` | [Atelier d'import](atelier.md) : lots ouverts, JSON par photo, `plan.json` |
| `./data/archive:/data/archive` | Originaux, RAW et JSON après export |

**Premier démarrage** : aucun compte n'existe. Le mot de passe à usage unique du compte `superadmin` est écrit dans les
journaux (`docker compose logs galadriel`) ; on s'en sert pour créer les comptes (voir [Comptes](comptes.md)).

Les migrations de la base sont appliquées au démarrage du conteneur. L'indexation de la bibliothèque se lance à la
demande : `docker compose exec galadriel python -m app.library scan` (voir [Bibliothèque et scan](bibliotheque.md)).

## Unraid

Pour tester avec la base complète de photos, le dépôt fournit `compose.unraid.yml`, qui utilise l'image publiée sur Docker
Hub (`mathmath350/galadriel`) au lieu de la construire.

1. Sur Unraid, créer le dossier du compose (par défaut `/mnt/user/appdata/galadriel`), y copier `compose.unraid.yml`
   sous le nom `docker-compose.yml`, et si besoin un `.env` à côté (chemins, `PUID`, `PGID`, port : voir les
   commentaires du fichier).
2. **Pointer `GALADRIEL_LIBRARY_DIR` sur une copie de la base de photos.** L'application écrit dans la bibliothèque (tags,
   dates, renommages, exports) : on ne teste pas sur l'original.
3. Depuis le poste de dev, après une [release dev](developpement.md#release) : `make publish`. Il épingle l'image par son
   empreinte dans le compose du serveur, la récupère et relance la stack.
4. Premier scan : `docker compose exec galadriel python -m app.library scan`.

Le conteneur tourne avec l'utilisateur d'Unraid (`99:100`, `nobody:users`), sans capacité Linux et avec un système de
fichiers en lecture seule : les fichiers créés dans les partages restent à l'utilisateur d'Unraid. Le dossier d'état
(`GALADRIEL_STATE_DIR`) et ceux de l'atelier doivent être **accessibles en écriture** à cet utilisateur.

## Téléphone

Sur Android, installer **Syncthing-Fork** et partager le dossier de scans vers la boîte d'arrivée (`data/inbox`). Les
fichiers apparaissent dans la file de l'interface dès qu'ils sont synchronisés. Le dossier doit être en **Envoi seul**
sur le téléphone et en **Réception seule** sur le serveur : l'ouverture d'un lot déplace les fichiers hors de la boîte
d'arrivée, ce qu'un partage dans les deux sens propagerait au téléphone (suppression).

## Prérequis hors Docker

Python ≥ 3.11, Node.js ≥ 22, `exiftool` (`sudo apt install libimage-exiftool-perl`), GNU Make. Voir
[Développement](developpement.md).
