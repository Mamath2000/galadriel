---
title: Développement
description: Lancement local, commandes make, structure du code et conventions de Galadriel
sidebar_position: 10
---

# Développement

Back **FastAPI** (`backend/`), front **React + Vite + TypeScript** (`frontend/`).

## Lancement local

```bash
make install   # venv Python (backend/.venv) + npm ci ; vérifie exiftool
make demo      # 3 scans fictifs dans data/inbox (ou déposer ses propres scans, DNG compris)
make dev       # API (rechargement auto) + interface ; Ctrl-C arrête tout
```

L'API écoute sur le port 8000 et l'interface sur le 5173 (voir [Configuration](configuration.md#ports)).

## Commandes

`make help` liste tout.

| Commande | Effet |
|---|---|
| `make dev` / `make start` / `make stop` | Développement (API + Vite) / API seule comme en production / arrêt |
| `make logs [N=100]` | Suit le journal de `make start` |
| `make fmt` / `make lint` / `make test` | ruff format ; ruff + `tsc` ; pytest |
| `make check` | lint + tests + build : ce que lance la CI |
| `make build` / `make docker-build` | Build du front / image locale `galadriel:latest` |
| `make db-upgrade` / `make db-check` | Applique les migrations / vérifie modèles et migrations |
| `make db-revision MSG="…"` / `make db-reset` | Génère une migration / recrée la base locale |
| `make db-export` / `make db-import IN=…` / `make db-rebuild` | Voir [Base de données](base-de-donnees.md#sauvegarde-et-reconstruction) |
| `make scan [THUMBS=0]` | Indexe la bibliothèque, voir [Bibliothèque et scan](bibliotheque.md) |
| `make bench [PHOTOS=50000]` | Temps de réponse de l'API sur une bibliothèque fictive, voir [Temps de réponse](bibliotheque.md#temps-de-réponse) |

## Structure

| Chemin | Contenu |
|---|---|
| `backend/app/main.py` | Routes FastAPI |
| `backend/app/service.py` | Boîte d'arrivée, aperçus, export |
| `backend/app/images.py`, `dng.py` | Chargement des images et RAW, détection des bords, redressement |
| `backend/app/metadata.py` | Écriture des métadonnées (exiftool) |
| `backend/app/db/` | Index de la bibliothèque : modèles, requêtes, sauvegarde, migrations Alembic, commandes `python -m app.db` |
| `backend/app/library/` | Scanner : parcours, règle de date (`dates.py`), exiftool en `-stay_open`, miniatures, tâche de fond de l'API, `python -m app.library scan` |
| `backend/app/atelier/` | Fichiers de l'atelier d'import : JSON par photo, `plan.json`, chemin et nom des groupes (`groups.py`), écriture atomique (`files.py`), ouverture d'un lot (`inbox.py`), vignettes et aperçus en cache (`previews.py`), routes `/api/atelier` (`api.py`) |
| `tools/bench_library.py` | Banc d'essai de l'API (`make bench`) |
| `backend/tests/` | Tests pytest (les tests d'export sont ignorés sans exiftool) |
| `frontend/src/App.tsx`, `router.ts`, `theme.css` | Socle de l'interface : barre du haut, navigation (routage par `#/…`), colonne Bibliothèque, thème sombre |
| `frontend/src/library/` | Consultation : Explorer (décennies, années, mois), chronologie (`Timeline.tsx`), recherche, pages dossier et tag, grille de photos à défilement continu, client de l'API |
| `frontend/src/atelier/` | Atelier : écrans Lots et Vérifier, outil de recadrage (`CropTool.tsx`), client de l'API |
| `frontend/src/import/` | Import (POC) : boîte d'arrivée, recadrage, export, ouvert par le bouton « Importer » en attendant l'assistant |

## Conventions

- Les coins de recadrage sont **normalisés (0..1)**, dans l'ordre haut gauche, haut droite, bas droite, bas gauche ;
  l'image entière = pas de coins.
- Le nom de groupe vient de l'utilisateur : toujours le passer par `service.safe_group` (pas de `..`).
- Les photos sont identifiées par un hash de leur chemin relatif, jamais par un chemin fourni par le client.
- Base : types génériques SQLAlchemy, énumérations en `VARCHAR` + `CHECK` (pas de type `ENUM` natif), aucune fonction
  de date propre à un moteur. Les tests compilent le schéma et les requêtes pour PostgreSQL.
