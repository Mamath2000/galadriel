---
title: Configuration
description: Variables d'environnement, répertoires et ports de Galadriel
sidebar_position: 2
---

# Configuration

## Variables d'environnement

Modèle : `.env.example`. Les valeurs par défaut sont celles d'un lancement local hors Docker ; l'image Docker fixe
la racine des données à `/data`.

| Variable | Défaut | Image Docker | Rôle |
|---|---|---|---|
| `GALADRIEL_DATA` | `./data` | `/data` | Racine des données : base commune, lieux GeoNames et instances, voir [Répertoires](#répertoires) |
| `GALADRIEL_INSTANCE` | vide | à fournir | Instance servie par ce processus. Obligatoire : elle doit avoir été créée par la [console](comptes.md#console) (il n'y a pas d'instance par défaut) |
| `GALADRIEL_SESSION_IDLE_HOURS` / `GALADRIEL_SESSION_DAYS` | `12` / `7` | idem | Fin d'une session sans utilisation / fin absolue, voir [Comptes](comptes.md#sessions) |
| `GALADRIEL_COOKIE_SECURE` | vide | vide | `true` / `false` forcent l'attribut `Secure` du cookie de session ; vide = selon la requête |
| `GALADRIEL_TRUST_PROXY` | vide | vide | Adresse exacte du proxy inverse de confiance (`X-Forwarded-For`, `X-Forwarded-Proto`) |
| `GALADRIEL_TRASH_DAYS` | `30` | idem | Jours pendant lesquels une suppression reste restaurable, voir [Historique et corbeille](bibliotheque.md#historique-annulation-et-corbeille) |
| `GALADRIEL_STATIC` | non défini | `/app/static` | Répertoire du build de l'interface, servi par l'API |
| `GALADRIEL_CONSOLE_STATIC` | non défini | `/app/static-console` | Répertoire du build de la console, servi par son processus |
| `GALADRIEL_API` | `http://127.0.0.1:8000` | — | Développement seulement : adresse de l'API pour le proxy de Vite |

## Répertoires

Tout est sous `GALADRIEL_DATA` ([Architecture multi-instance](architecture.md#données)) ; aucun chemin d'instance ne
se règle à part.

```
GALADRIEL_DATA/
  console/core.db              base commune : registre des instances, comptes, sessions, gestionnaires et journal de la console
  shared/geonames/             lieux GeoNames : fichiers téléchargés et geonames.db, communs à toutes les instances
  instances/<id>/
    library/                   bibliothèque de photos, destination des JPEG exportés, indexée par la base
    inbox/                     boîte d'arrivée (scans bruts : DNG, JPG, HEIC…), alimentée par Syncthing
    atelier/                   atelier d'import : lots en cours, JSON à côté de chaque photo, plan.json
    archive/                   originaux, RAW et JSON des photos exportées ou écartées, jamais modifiés
    state/                     galadriel.db (index de l'instance), miniatures (thumbs/), aperçus, places.json, backups/
```

Les trois bases sont en SQLite, voir [Base de données](base-de-donnees.md).

## Ports

| Port | Service |
|---|---|
| 8000 | API et interface (production : l'interface est servie par l'API) |
| 8010 | Console de gestion des instances : réseau local seulement, jamais derrière le proxy |
| 5173 | Interface Vite en développement (`make dev`) |
| 5174 | Interface Vite de la console en développement (`make console`) |
| 8384 | Administration de Syncthing |

En développement, les ports sont figés dans `.env.local` (gitignoré) et ne se passent pas en ligne de commande :

```make
override PORT := 8000
override WEB_PORT := 5173
override CONSOLE_PORT := 8010
override CONSOLE_WEB_PORT := 5174
```

La console utilise les mêmes variables de données, de session et de proxy, sans `GALADRIEL_INSTANCE`.

La racine des données et l'instance servie par `make dev` / `make start` se règlent de la même façon :

```make
DATA := /chemin/vers/data      # défaut : data/ à la racine du dépôt (gitignoré)
INSTANCE := essai              # créée d'abord par make instance-create ID=essai OWNER=…
```
