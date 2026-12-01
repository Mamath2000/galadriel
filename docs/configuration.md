---
title: Configuration
description: Variables d'environnement, répertoires et ports de Galadriel
sidebar_position: 2
---

# Configuration

## Variables d'environnement

Modèle : `.env.example`. Les valeurs par défaut sont celles d'un lancement local hors Docker ; l'image Docker fixe
les chemins sous `/data`.

| Variable | Défaut | Image Docker | Rôle |
|---|---|---|---|
| `GALADRIEL_INBOX` | `./data/inbox` | `/data/inbox` | Boîte d'arrivée (scans bruts : DNG, JPG, HEIC…), alimentée par Syncthing |
| `GALADRIEL_DATA` | `./data/state` | `/data/state` | État de l'application : base SQLite, miniatures (`thumbs/`), aperçus, sauvegardes JSON, lieux récents (`places.json`), fichiers GeoNames (`geonames/`) |
| `GALADRIEL_LIBRARY` | `./data/library` | `/data/library` | Bibliothèque de photos et destination des JPEG exportés, indexée par la base |
| `GALADRIEL_ATELIER` | `./data/atelier` | `/data/atelier` | [Atelier d'import](atelier.md) : lots en cours, JSON à côté de chaque photo, `plan.json` des groupes |
| `GALADRIEL_ARCHIVE` | `./data/archive` | `/data/archive` | Originaux, RAW et JSON des photos exportées ou écartées, jamais modifiés |
| `GALADRIEL_DB_URL` | vide | vide | URL SQLAlchemy de la base. Vide = SQLite dans `GALADRIEL_DATA/galadriel.db`. Exemple PostgreSQL : `postgresql+psycopg://galadriel@db/galadriel` (pilote `psycopg` à ajouter) |
| `GALADRIEL_SESSION_IDLE_HOURS` / `GALADRIEL_SESSION_DAYS` | `12` / `7` | idem | Fin d'une session sans utilisation / fin absolue, voir [Comptes](comptes.md#sessions) |
| `GALADRIEL_COOKIE_SECURE` | vide | vide | `true` / `false` forcent l'attribut `Secure` du cookie de session ; vide = selon la requête |
| `GALADRIEL_TRUST_PROXY` | vide | vide | Adresse exacte du proxy inverse de confiance (`X-Forwarded-For`, `X-Forwarded-Proto`) |
| `GALADRIEL_TRASH_DAYS` | `30` | idem | Jours pendant lesquels une suppression reste restaurable, voir [Historique et corbeille](bibliotheque.md#historique-annulation-et-corbeille) |
| `GALADRIEL_RESET_SUPERADMIN` | vide | vide | `true` : émet au démarrage un mot de passe superadmin valable 15 min (récupération) |
| `GALADRIEL_STATIC` | non défini | `/app/static` | Répertoire du build de l'interface, servi par l'API |
| `GALADRIEL_API` | `http://127.0.0.1:8000` | — | Développement seulement : adresse de l'API pour le proxy de Vite |

## Ports

| Port | Service |
|---|---|
| 8000 | API et interface (production : l'interface est servie par l'API) |
| 5173 | Interface Vite en développement (`make dev`) |
| 8384 | Administration de Syncthing |

En développement, les ports sont figés dans `.env.local` (gitignoré) et ne se passent pas en ligne de commande :

```make
override PORT := 8000
override WEB_PORT := 5173
```

La bibliothèque utilisée par `make dev` / `make start` se règle de la même façon (`override LIBRARY := /chemin`) ;
par défaut c'est `data-images/` à la racine du dépôt (gitignoré).
