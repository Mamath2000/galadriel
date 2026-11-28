---
title: Bibliothèque et scan
description: Indexation de la bibliothèque - parcours, règle de date, tags, rescan incrémental, miniatures
sidebar_position: 4
---

# Bibliothèque et scan

Le scanner parcourt la bibliothèque (`GALADRIEL_LIBRARY`) et alimente l'[index](base-de-donnees.md). Il **ne modifie
jamais les fichiers** : il lit les métadonnées (exiftool) et prépare des miniatures à côté, dans `GALADRIEL_DATA`.

```bash
make scan            # incrémental ; THUMBS=0 pour ne pas préparer les miniatures
```

Depuis l'interface ou un script : `POST /api/library/scan` lance un scan en tâche de fond (`409` si un scan est déjà en
cours), `GET /api/library/scan` donne la progression (`running`, `stats`, `error`). Le scan ne se lance pas tout seul
au démarrage.

## Fichiers indexés

- Images JPG, PNG, TIFF, WebP et RAW (DNG, CR2, CR3, NEF, ARW, ORF, RW2), dans toute l'arborescence.
- **Paire RAW + JPEG** du même nom dans le même dossier (`x.jpg` et `x.dng`) : **une seule photo**, le JPEG est
  affiché et le RAW est noté comme fichier d'origine.
- **XMP annexe** (`x.xmp` ou `x.dng.xmp`) : son XMP remplace celui du fichier. C'est là que vont les tags et les dates
  des RAW, qu'on ne modifie pas.
- Ignorés : dossiers et fichiers cachés (`.stfolder`, `.stversions`…), `@eaDir` (Synology), `#recycle`, corbeilles.

## Date de prise de vue

Chaque photo reçoit une date, sa **précision** (année, mois, jour, heure) et sa **source** (`exif`, `path`, `unknown`).
Dans l'ordre :

| # | Source | Retenue quand |
|---|---|---|
| 1 | XMP `photoshop:DateCreated` (`1970`, `1970:07`, `1970:07:14`…) | toujours : c'est la date saisie à l'export, avec sa précision |
| 2 | EXIF `DateTimeOriginal` (ou `CreateDate`) | elle concorde avec l'année du dossier à un an près, ou le chemin n'a pas d'année |
| 3 | Nom de dossier : `1977/`, `1977 - Noël/`, `1977-07 - Vacances/` | le dossier le plus profond qui porte une année (et éventuellement un mois) |
| 4 | Nom de fichier : `IMG_20050714_153012`, `2005-07-14 …` | rien d'autre |
| 5 | — | date inconnue : photo dans la file « sans date » |

La règle 2 distingue deux cas qui se ressemblent :

- **vraie photo numérique** rangée dans `2005 - Noël/` et datée du 1er janvier 2006 par l'appareil : l'EXIF est gardé
  (précision à la seconde) ;
- **photo papier scannée au téléphone** et rangée dans `1967/` : son EXIF est la date du scan (2026). Le dossier
  l'emporte (`1967`, précision année, source `path`) et **le GPS est ignoré** (c'est le lieu du scan).

Les fichiers produits par l'ancien export portent une date partielle complétée en `AAAA:01:01 12:00:00` (année seule)
ou `AAAA:MM:01 12:00:00` (mois seul) : ces motifs sont relus avec leur précision. L'export écrit désormais aussi la date
XMP partielle, qui ne laisse plus de place au doute.

## Tags, description, lieu

| Donnée | Lue dans |
|---|---|
| Tags | `XMP:HierarchicalSubject` : `Personnes\|Paul` → personne, `Lieux\|Bretagne` → lieu, autre → thème ; `XMP:Subject` et `IPTC:Keywords` → thème |
| Description | `XMP:Description`, sinon `EXIF:ImageDescription`, sinon `IPTC:Caption-Abstract` (les textes d'appareil comme « OLYMPUS DIGITAL CAMERA » sont ignorés) |
| Lieu | `XMP:Location`, sinon « ville, pays » |
| GPS | EXIF, seulement si la date EXIF est celle de la prise de vue (voir ci-dessus) |
| Dimensions | taille affichée, orientation EXIF appliquée |

Les fichiers sont la référence : à chaque relecture, les tags de la photo sont remplacés par ceux du fichier.

## Rescan incrémental

- Un fichier n'est relu que si sa taille, sa date de modification, celle de son XMP annexe ou son RAW associé ont
  changé ; une miniature manquante est refaite.
- Les écritures sont validées par lots de 500 : un **premier scan interrompu reprend** là où il s'était arrêté.
- Les photos disparues sont retirées de l'index (avec leurs miniatures) seulement si le parcours est allé au bout. Les
  dossiers devenus vides et les tags qui ne servent plus à aucune photo ni à aucun album sont retirés aussi.
- **Garde-fou** : si la bibliothèque paraît vide alors que l'index ne l'est pas (montage absent), rien n'est retiré et
  le scan se termine en erreur.

:::note Déplacement de fichiers
Une photo déplacée ou renommée est vue comme une suppression suivie d'un ajout : elle perd son statut de favori.
:::

## API de consultation

| Route | Contenu |
|---|---|
| `GET /api/library/summary` | Total, photos sans date, favoris, première et dernière année, albums |
| `GET /api/library/years` | Par année : nombre, répartition sur les 12 mois (frise), photos datées de l'année seulement, 4 photos de couverture |
| `GET /api/library/years/{année}` | Les 12 mois (nombre, 3 photos de couverture) et le « mois inconnu » (photos datées de l'année seulement) |
| `GET /api/library/photos` | Photos dans l'ordre chronologique, sans date à la fin. Filtres `year`, `month` (`0` = mois inconnu), `undated`, `folder` ; pagination par curseur opaque (`next`), `limit` ≤ 500 |
| `GET /api/library/photos/{uid}/thumb/{320\|1280}` | Miniature WebP, `Cache-Control` un jour puis revalidation par `ETag` (304) |
| `POST` / `GET /api/library/scan` | Lancer un scan, suivre sa progression |

Les photos de couverture sont choisies dans l'ordre de leur identifiant (un hash) : un échantillon étalé et stable d'un
appel à l'autre.

## Miniatures

Deux tailles, 320 et 1280 px (plus grand côté), en **WebP** qualité 75 : `GALADRIEL_DATA/thumbs/<uid[:2]>/<uid>-<taille>.webp`.
Le WebP est deux fois plus léger que le JPEG sur des scans (environ 85 Ko par photo pour la grande taille, soit ~4 Go
pour 48 000 photos). Les JPEG sont décodés directement à échelle réduite ; la génération est parallélisée.

Ordre de grandeur mesuré : 335 scans (1,4 Mo chacun) indexés avec miniatures en 15 s, rescan sans changement en 0,1 s.
