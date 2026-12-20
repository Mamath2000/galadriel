---
title: GalWin, client Windows
description: Cadrage de GalWin - application Windows de consultation et d'import au-dessus du serveur Galadriel, cartographie du code existant, décisions et jalons
sidebar_position: 10
---

# GalWin, client Windows

GalWin est une application Windows qui sert à **présenter les photos** de façon fluide et à **les importer** (atelier
local), au-dessus d'un serveur Galadriel qui reste **la référence**. Ce n'est pas une copie autonome de Galadriel : le
serveur garde la bibliothèque, l'archive, les comptes et les partages, et reste accessible avec les mêmes photos.

Document de cadrage (décembre 2026). Il s'appuie sur une lecture de la documentation, des modèles, de la politique des
routes, du scanner, du writer et de `execute.py` ; ce qui reste à vérifier est marqué « à vérifier ».

## Décisions

| Sujet | Décision |
|---|---|
| Rôle | Client du serveur, pas une application autonome. Le serveur reste la référence ; le partage reste géré côté serveur (la commande pourra partir de GalWin plus tard). |
| Remontée du téléphone | Inchangée : téléphone ► Syncthing ► boîte d'arrivée du serveur (le PC n'a pas besoin d'être allumé). |
| Import | GalWin récupère ce qui est arrivé depuis sa dernière synchro, fait l'atelier en local (plus rapide), puis dépose le résultat sur le serveur. Il peut aussi injecter des fichiers du PC. |
| Propriété d'un lot | Un lot a **un seul propriétaire à la fois** : GalWin le réclame, le serveur ne le traite plus. Pas de fusion. |
| Moteur | **Python**, embarqué avec GalWin. Le noyau de traitement (rendu, EXIF, plan) est extrait du backend pour être partagé. |
| Interface | **WebView2** qui charge le front React existant : même visuel, même navigation. Le moteur local sert le front et la même forme d'API que le serveur. Interface native seulement si le test de fluidité échoue. |
| Dépôt | **Même dépôt que Galadriel**, pas de dépôt GalWin séparé : le noyau partagé, le front et l'API évoluent ensemble. GalWin a son propre dossier (moteur local et packaging), le front React reste commun. |
| Bibliothèques volumineuses | Plusieurs dizaines à 100 Go : pas de réplique complète. Cache local de miniatures et accès à l'API du serveur. |
| Écritures depuis GalWin | Oui : métadonnées (date, lieu, description, tags), rotation, favoris, albums, dossiers. |
| Hors-ligne | Pas dans une première version. |
| Accès distant | Par le reverse proxy, comme le site (le VPN n'est pas prévu pour cela). |
| Reporté | Recadrage d'une photo déjà exportée (voir [Photo et original](#photo-et-original)). |

## Cartographie du code existant

### Métadonnées : les fichiers font foi

L'index SQLite est reconstructible ([Base de données](base-de-donnees.md)). Dans les fichiers (XMP, EXIF, IPTC, ou XMP
annexe pour les RAW) : date et sa précision, lieu, description, GPS, tags. **Seuls les albums et les favoris n'existent
qu'en base.** Les favoris sont rattachés au chemin relatif et `uid` est un hash de ce chemin : un déplacement ou un
renommage change l'`uid` et perd le favori.

Pour l'affichage, GalWin n'a donc pas à répliquer l'index : l'API du serveur et un cache de miniatures suffisent.
Albums et favoris passent par l'API.

### API existante

- **Consultation** (rôle lecteur) : résumé, années, mois, dossiers, tags, recherche, photos paginées par curseur,
  miniatures WebP 320 et 1280 px (déjà préparées au scan), image complète, original, avec `ETag`.
- **Écritures** (opérateur) : `PATCH` d'une photo, tags par lot, favoris, albums, opérations sur les fichiers (dossiers,
  ordre, corbeille) journalisées et annulables (`library/ops.py`).
- **Atelier** : analyse de la boîte d'arrivée, lots, photos, groupes, plan, exécution. Toute la chaîne existe côté serveur.
- Chaque route est classée dans `auth/policy.py` (public, session, shared, reader, operator, owner) ; une route non
  classée est refusée.

### Manques côté serveur

1. **Authentification d'application** : la session repose sur un cookie `SameSite=Strict` avec contrôle CSRF. Il faut
   une session par en-tête `Authorization` liée à un appareil, qui peut réutiliser `SessionService`.
2. **Flux de changements** : rien ne dit « ce qui a changé depuis X ». Il faut un curseur et des suppressions
   horodatées ; le scanner (taille, `mtime_ns`) et le journal `library_op` (déplacements) fournissent la matière.
3. **Boîte d'arrivée en lecture** : `GET /api/atelier/inbox` ne rend que des comptes. Il faut lister et télécharger les
   fichiers, puis les réclamer ou les acquitter.
4. **Dépôt d'export** : un point d'accès qui reçoit un paquet (JPEG finis avec métadonnées, originaux, JSON, nom et date
   du groupe) et fait la mise en place, l'index et l'archive.

### Atelier local et dépôt d'export

`execute.py` enchaîne cinq étapes. Le découpage proposé :

| Étape | Où |
|---|---|
| 1. Rendu (cadre, rotation, noir et blanc) | GalWin |
| 2. Métadonnées (EXIF effacé ou gardé, XMP écrit puis relu) | GalWin |
| 3. Mise en place sans écraser, numérotation `<groupe> - 001.jpg` | **Serveur** |
| 4. Mise à jour de l'index | **Serveur** |
| 5. Archive des originaux et des JSON | **Serveur** |

La numérotation suit le plus grand numéro présent dans le dossier : la laisser au serveur évite toute collision.

Code réutilisable côté GalWin (à vérifier) : `images.py` (chargement RAW et DNG, redressement, rotation, détection des
bords), le wrapper `exiftool`, les modèles de plan et de valeurs (`atelier/groups.py`, `values.py`, `files.py`).
Code couplé à la base : `execute.py`, `writer.refresh`, `scanner`, `Instance`. **Il faut extraire un noyau sans accès
à la base**, partagé entre le serveur et GalWin.

Pour l'injection de fichiers du PC, deux voies : dépôt par l'API, ou appairage Syncthing du PC comme un téléphone (limite
actuelle : 10 appareils par instance).

### Photo et original

Une photo exportée n'est **pas reliée à son original** : l'archive est rangée par lot (`archive/<lot>/`) et rien dans la
bibliothèque ne pointe vers l'original ni vers le JSON qui contient le cadre. Recadrer après coup exige un lien stable,
l'accès à l'archive et une opération « remplacer par un nouveau rendu » qui respecte la règle de non-écrasement et le
journal. **Reporté**, mais une référence écrite dans le XMP à l'export (identifiant source, lot d'archive) évite de devoir
tout rattraper plus tard. La rotation est plus simple : le writer sait déjà écrire l'orientation (à vérifier : route).

### Front

- Les écrans de consultation passent par `useSource()` (client d'API et liens). Quelques `fetch("/api/…")` en dur sont à
  regrouper (favori, suppression d'album, suppression de groupe). Servi par le moteur local sur `127.0.0.1`, le front
  fonctionne sans changement d'adresse ; le jeton du serveur reste côté moteur.
- **`PhotoGrid` n'est pas virtualisé** : les pages par curseur s'accumulent dans la page, avec `loading="lazy"` sur les
  images seulement. À plusieurs dizaines de milliers de photos, la page porterait autant de vignettes. La chronologie ne
  monte un mois que lorsqu'il approche de l'écran. Correction localisée : une grille à fenêtrage qui garde `Tile`, le
  visuel et la pagination (profite aussi au web).

## Jalons

| # | Jalon | Contenu | Dépend de |
|---|---|---|---|
| J0 | Prototype de mesure | WebView2 chargeant le front, petit moteur Python servant les miniatures du disque, grille virtualisée ; essai sur une bibliothèque de 50 000 photos. Critère : défilement et ouverture fluides. | — |
| J1 | Socle serveur | Jetons d'application par appareil, flux de changements, boîte d'arrivée en lecture (lister, télécharger, réclamer). | — |
| J2 | Noyau Python partagé | Extraire rendu, EXIF et plan sans base ; le serveur l'utilise aussi. | — |
| J3 | Consultation | Moteur local compatible avec l'API, cache de miniatures, modification de métadonnées, rotation, favoris et albums. | J0, J1 |
| J4 | Atelier local | Réclamer des lots, trier, grouper, retoucher en local. | J1, J2, J3 |
| J5 | Dépôt d'export et injection | Point d'accès serveur (étapes 3 à 5), envoi du paquet, ajout de fichiers du PC. | J1, J2, J4 |
| J6 | Packaging Windows | Moteur Python et `exiftool` embarqués, installeur, mises à jour, premier lancement. | J3 |
| — | Référence à l'original dans le XMP | Écrite à chaque export, sans effet visible ; prépare le recadrage après coup. | indépendant, peut se faire tôt |

Plus tard : recadrage après coup, hors-ligne avec file d'attente, commande de partage depuis GalWin.

## Conséquences du dépôt unique

- Le noyau partagé (J2) est un paquet Python du dépôt, importé par le serveur et par GalWin ; une seule suite de tests.
- Une version d'API par version du serveur, et GalWin refuse de parler à un serveur trop ancien (ou l'inverse) : les deux
  se livrent depuis le même dépôt mais pas au même moment.
- La CI doit construire GalWin sous Windows (runner Windows) en plus de l'image Docker, et `make check` ne doit pas
  dépendre de Windows pour le reste. Les tests du noyau tournent sur les deux.
- La licence (PolyForm Noncommercial) et le `CHANGELOG` couvrent GalWin ; les entrées indiquent leur zone (serveur, GalWin).

## Questions ouvertes

- Qui peut utiliser GalWin : propriétaire et opérateurs seulement (l'atelier est réservé à l'opérateur), ou aussi un
  lecteur pour la consultation seule ?
- Appairage d'un PC : par l'API ou comme un téléphone ; effet de la limite de 10 appareils.
- Mises à jour de GalWin quand l'API du serveur évolue : versionner l'API et refuser un client trop ancien.
- Sauvegarde du serveur : une écriture est refusée pendant la sauvegarde (`503 backup_in_progress`) ; GalWin doit le gérer.
