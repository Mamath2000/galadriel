---
title: Atelier d'import
description: Atelier d'import - ouverture d'un lot, vérification photo par photo, JSON par photo, plan des groupes, chemin et nom des groupes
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

## Ouverture d'un lot

**Un sous-dossier de la boîte d'arrivée = un lot.** Les fichiers posés directement à la racine forment un lot nommé
`<YYYY-MM-DD HH:MM>` au moment de l'ouverture. Ouvrir un lot **déplace ses fichiers** dans `GALADRIEL_ATELIER/<lot>/` :
la boîte d'arrivée reste une simple zone de dépôt.

| Fichier | À l'ouverture |
|---|---|
| Image prête (JPG, PNG, TIFF, WebP, DNG et autres RAW) | Déplacée ; un RAW et un JPEG de même nom de base forment une seule photo |
| Modifiée depuis moins de 30 s, temporaire Syncthing (`.syncthing.*.tmp`), image illisible ou tronquée | **Laissée** dans la boîte d'arrivée, reprise à l'ouverture suivante |
| Non pris en charge (`.txt`, HEIC…) | Déplacé avec le lot et signalé |
| `.json` | Laissé (nom réservé aux JSON des photos) et signalé |
| Sous-dossier d'un lot, fichier caché | Laissé ; les sous-dossiers sont signalés |

- **Lot déjà présent dans l'atelier** (fichiers arrivés après une première ouverture) : les fichiers **s'ajoutent au
  lot**. Un RAW arrivé après son JPEG rejoint donc sa photo. Si un nom de fichier existe déjà, toute la photo change de
  nom de base : `b.jpg` + `b.dng` → `b (2).jpg` + `b (2).dng`. Rien n'est jamais écrasé.
- **Déplacement** fichier par fichier : lien dur puis suppression sur un même système de fichiers, sinon copie,
  `fsync`, contrôle de la taille, puis suppression (cas de deux montages Docker distincts). Une copie qui échoue laisse
  l'original en place. Le dossier du lot est supprimé une fois vide.
- **Lisibilité** vérifiée à l'ouverture seulement : JPEG décodé en taille réduite (tout le flux est lu), RAW TIFF
  (DNG, NEF, CR2, ARW) dont toutes les données référencées sont présentes dans le fichier.
- **Syncthing** : le dossier doit être en « Envoi seul » sur le téléphone et « Réception seule » sur le serveur, sinon
  déplacer les fichiers hors de la boîte d'arrivée les supprimerait du téléphone.

API :

| Route | Rôle |
|---|---|
| `GET /api/atelier/inbox` | Lots à ouvrir : `id`, `name` (`null` = racine), `photos`, `files`, `pending` (nom, raison), `unsupported`, `subfolders` |
| `POST /api/atelier/inbox/{id}/open` | Ouvre le lot : `lot`, `merged`, `moved`, `photos`, `renamed`, et ce qui reste (`pending`…) ; `404` lot introuvable, `409` rien à ouvrir |

## Lots et photos (API)

Les lots et les photos sont désignés par une empreinte (`id`) de leur nom et de leur clé `<lot>/<nom de base>`,
jamais par un chemin fourni par le client.

| Route | Rôle |
|---|---|
| `GET /api/atelier/lots` | Lots de l'atelier : `total`, `checked`, `discarded`, `todo`, `grouped`, `next` (rang de la première photo à vérifier), `errors` (JSON illisibles), `cover` (4 photos) ; `plan_error` si `plan.json` est illisible |
| `GET /api/atelier/lots/{id}` | Le lot et ses photos dans l'ordre des noms : fichiers, réglages du JSON, groupe, `error` |
| `PATCH /api/atelier/photos/{id}` | Modifie les champs envoyés du JSON (les autres restent tels quels) : `422` valeur invalide, `409` JSON ou `plan.json` illisible (jamais écrasés) |
| `GET /api/atelier/photos/{id}/thumb` | Vignette WebP 320 px (aperçu intégré pour un RAW seul) |
| `GET /api/atelier/photos/{id}/image` | Aperçu JPEG 2000 px **dans le repère de l'original** (orientation EXIF appliquée, sans rotation) ; `X-Galadriel-Source` : `image`, `raw`, `raw-jxl` ou `preview` (RAW non développé) |
| `POST /api/atelier/photos/{id}/detect?mode=` | Bords détectés, coins dans le repère de l'original ; `null` si rien de convaincant |
| `GET /api/atelier/tags` | Tags utilisés dans l'atelier, avec leur nombre de photos |

- **Écarter** une photo la retire de son groupe. Une date ou un lieu égal à celui du groupe n'est pas répété dans le JSON.
- Vignettes et aperçus sont générés à la demande et gardés dans `GALADRIEL_DATA/atelier-previews/` (régénérés quand
  la source change) ; ce cache peut être supprimé.

## Écrans

Onglet **Atelier** de la barre du haut.

**Lots** (`#/atelier`) : les lots arrivés dans la boîte d'arrivée (rafraîchis toutes les 15 s), avec **Ouvrir** et le
compte rendu de l'ouverture (photos ouvertes, fichiers renommés, laissés ou non pris en charge) ; puis les lots de
l'atelier avec leur avancement (vérifiées, écartées, à vérifier) et **Commencer**, **Reprendre à la photo n** (la
première à vérifier) ou **Revoir**.

**Vérifier, photo par photo** (`#/atelier/lot/<id>?n=<rang>`) :

- **Recadrage** : en mode libre, 4 coins déplaçables à la souris, au doigt ou au clavier (flèches, Maj : pas plus grand). Une photo
  à vérifier jamais recadrée est détectée automatiquement à sa première ouverture ; **Détecter** relance la
  détection selon le support (Auto, Tirage, Diapo), **Image entière** annule le recadrage. Les coins restent dans le
  repère de l'original : tourner l'image ne les change pas.
- **Cadre à proportion fixe** : choisir 1:1, 4:3, 3:2 ou 16:9 ; glisser l'intérieur du cadre pour le déplacer et sa
  poignée ↘ pour le redimensionner sans déformation. Quand la détection trouve les bords du tirage, le cadre reste
  dans ce contour. Le dernier mode et ratio sont repris sur les photos suivantes du lot sans cadre fixe enregistré ;
  chaque photo conserve sa propre valeur.
- **Rotation** (90°) et **noir et blanc**, appliqués à l'affichage ; le rendu se fait à l'exécution du plan.
- **Tags** : tags connus affichés par onglets (Thème, Personne, Lieu), ajout par clic ou saisie et retrait des tags
  appliqués ; **Mêmes tags que la précédente** ; **description**.
- **Vérifiée, suivante** / **Écarter** ; après la dernière photo, retour à la première encore à vérifier. Flèches et
  frise du lot pour naviguer.
- **Enregistrement au fil de l'eau** dans le JSON de la photo (400 ms après la dernière modification, et avant de
  changer de photo).

| Raccourci | Action |
|---|---|
| Entrée | Vérifiée, suivante |
| X | Écarter |
| ← → | Photo précédente / suivante |
| R, Maj+R | Tourner à droite, à gauche |
| B | Noir et blanc |
| T | Saisir un tag |
| P | Mêmes tags que la précédente |

Les raccourcis sont ignorés pendant une saisie (Échap quitte le champ).
Dans les onglets de catégories de tags, ← et → passent à l'onglet précédent ou suivant.

**Exécuter le plan** (`#/atelier/exporter[/<id>]`) : choisir un groupe ou tous les groupes prêts, puis relire le
récapitulatif avant de lancer l'exécution. Pour chaque photo, il indique le chemin et le nom de destination, la date,
le lieu, la description, les tags et les réglages de rendu ; les photos non exportées et leur raison sont également
affichées. Les photos écartées des lots terminés qui seront archivées sont listées séparément.

L'exécution produit les JPEG dans `GALADRIEL_LIBRARY/<YYYY>/<YYYY-MM-DD - Label>/`, efface l'EXIF d'origine,
écrit puis relit les métadonnées XMP, met à jour l'index et les miniatures sans rescan, et déplace les originaux
(RAW compris) et JSON vers `GALADRIEL_ARCHIVE/<lot>/`. Le suivi montre les fichiers réussis, les échecs et les
avertissements. Une photo en échec reste dans l'atelier avec son original. Les exports ne remplacent jamais un
fichier existant ; la numérotation continue après le plus grand rang du dossier.

## JSON d'une photo

```json
{
  "version": 1,
  "state": "checked",
  "corners": [[0.08, 0.11], [0.93, 0.09], [0.94, 0.9], [0.07, 0.92]],
  "crop_ratio": null,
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
| `crop_ratio` | `null` = coins libres ; proportion verrouillée parmi `1:1`, `4:3`, `3:2`, `16:9` |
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
