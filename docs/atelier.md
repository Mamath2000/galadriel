---
title: Atelier d'import
description: Fichiers de l'atelier - JSON par photo, plan des groupes, chemin et nom des groupes
sidebar_position: 6
---

# Atelier d'import

L'atelier est la zone de travail entre la boîte d'arrivée et la bibliothèque : on y vérifie les photos (recadrage,
noir et blanc, tags), on les regroupe, on les ordonne, puis on exécute le plan, qui exporte chaque groupe dans la
bibliothèque.

```
inbox ──ouverture du lot──► ATELIER (images + JSON à côté) ──exécution du plan──► bibliothèque (JPEG + XMP) ─► index
                                                                    └───────────► archive (originaux, RAW, JSON)
```

**L'atelier est fait de fichiers, sans table en base** : un JSON à côté de chaque photo, un `plan.json` pour les
groupes. La base reste un index reconstructible de la bibliothèque.

## Arborescence

```
GALADRIEL_ATELIER/
  plan.json                     # les groupes (communs à tous les lots) et l'ordre de leurs photos
  2026-11-28 14:05/             # un lot (sous-dossier venu de la boîte d'arrivée)
    20261128_140512.jpg
    20261128_140512.dng         # RAW de même nom de base : même photo
    20261128_140512.json        # JSON de la photo
```

Une photo est identifiée par sa clé `<lot>/<nom de base>` (`2026-11-28 14:05/20261128_140512`). Les fichiers et
dossiers cachés (`.stfolder`, fichiers temporaires) sont ignorés.

## JSON d'une photo

```json
{
  "version": 1,
  "state": "checked",
  "corners": [[0.08, 0.11], [0.93, 0.09], [0.94, 0.9], [0.07, 0.92]],
  "rotate": 90,
  "detect_mode": "paper",
  "bw": true,
  "source": null,
  "raw": {},
  "tags": [{"category": "person", "name": "Paul"}, {"category": "theme", "name": "plage"}],
  "description": "Sur la jetée",
  "date": {"year": 1987, "month": 7, "day": 14},
  "place": null
}
```

| Champ | Contenu |
|---|---|
| `version` | Version du format (1) |
| `state` | `todo` (à vérifier), `checked` (vérifiée), `discarded` (écartée) |
| `corners` | Coins normalisés (0..1) dans le repère de l'original, HG HD BD BG ; `null` = image entière |
| `rotate` | 0, 90, 180 ou 270, appliquée après le recadrage |
| `detect_mode` | Détection des bords : `auto`, `paper` (tirage), `slide` (diapositive) |
| `bw` | Rendu en noir et blanc |
| `source` | `jpeg`, `raw`, ou `null` = automatique (le JPEG s'il y en a un, sinon le RAW) |
| `raw` | Réglages du développement RAW |
| `tags` | Catégorie `person`, `place` ou `theme`, et nom |
| `description` | Texte libre |
| `date`, `place` | **Seulement s'ils diffèrent de ceux du groupe** ; sinon `null`, la photo reprend ceux du groupe |

- **JSON absent** : la photo est à vérifier, avec les réglages par défaut.
- **JSON illisible** (syntaxe, champ inconnu, valeur hors limites, version non prise en charge) : signalé, **jamais
  écrasé** ; il faut le corriger ou le supprimer à la main.
- **Écriture atomique** : fichier temporaire caché dans le même dossier, `fsync`, puis renommage. Une écriture
  interrompue laisse l'ancien fichier intact.

## plan.json

```json
{
  "version": 1,
  "groups": [
    {
      "id": "3f9a1c0b2d4e",
      "date": {"year": 1987, "month": 7, "day": null},
      "label": "Vacances",
      "place": "Carnac",
      "photos": ["2026-11-28 14:05/20261128_140512", "2026-11-28 14:05/20261128_140530"]
    }
  ]
}
```

Les groupes sont **communs à tous les lots**, et leurs photos sont **dans l'ordre d'export**. Règles vérifiées à chaque
lecture et écriture : une photo appartient à un groupe au plus, deux groupes ne visent pas le même dossier (sans
tenir compte de la casse), identifiants uniques.

## Chemin et nom d'un groupe

Un groupe devient un dossier de la bibliothèque, calculé à partir de sa date et de son label :

| Date connue | Dossier | Fichiers exportés |
|---|---|---|
| au jour | `1987/1987-07-14 - Vacances` | `1987-07-14 - Vacances - 001.jpg` |
| au mois | `1987/1987-07-xx - Vacances` | `1987-07-xx - Vacances - 001.jpg` |
| à l'année | `1987/1987-xx-xx - Vacances` | `1987-xx-xx - Vacances - 001.jpg` |

- L'**année est obligatoire** ; mois et jour inconnus s'écrivent `xx`, et la précision de la date s'en déduit.
- Le label est nettoyé (espaces) et ne peut contenir ni `/`, ni `\`, ni caractère interdit sous Windows, ni finir par
  un point ; le chemin passe par `safe_group`.
- Le rang des fichiers a 3 chiffres (4 au-delà de 999 photos).

## Répertoires

`GALADRIEL_ATELIER` (atelier) et `GALADRIEL_ARCHIVE` (originaux, RAW et JSON après export, jamais modifiés) : voir
[Configuration](configuration.md).
