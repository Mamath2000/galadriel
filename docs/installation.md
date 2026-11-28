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
| `./data/inbox:/data/inbox` | Boîte d'arrivée : scans reçus par Syncthing. Jamais modifiée par Galadriel |
| `./data/export:/data/export` | Photos exportées, à indexer dans PhotoPrism / Nextcloud |
| `./data/state:/data/state` | Base SQLite (`galadriel.db`), miniatures (`thumbs/`, ~4 Go pour 48 000 photos), aperçus, sauvegardes JSON (`backups/`) |
| `./data/library:/data/library` | Bibliothèque de photos (référence de la consultation) |

Les migrations de la base sont appliquées au démarrage du conteneur. L'indexation de la bibliothèque se lance à la
demande : `docker compose exec galadriel python -m app.library scan` (voir [Bibliothèque et scan](bibliotheque.md)).

## Téléphone

Sur Android, installer **Syncthing-Fork** et partager le dossier de scans vers la boîte d'arrivée (`data/inbox`). Les
fichiers apparaissent dans la file de l'interface dès qu'ils sont synchronisés.

## Prérequis hors Docker

Python ≥ 3.11, Node.js ≥ 22, `exiftool` (`sudo apt install libimage-exiftool-perl`), GNU Make. Voir
[Développement](developpement.md).
