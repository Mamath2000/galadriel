# Galadriel

> *Le miroir de Galadriel montre ce qui fut.*

Galadriel aide à numériser de vieilles photos papier avec un téléphone : on photographie (en RAW si on veut),
Galadriel **redresse et recadre**, **efface l'EXIF du téléphone**, **injecte la vraie date / le lieu / la description**,
puis **range par groupe dans des répertoires** que PhotoPrism ou Nextcloud indexent.

## Fonctionnement

```
Téléphone ──Syncthing──► data/inbox ──► Galadriel (détection des bords, recadrage, EXIF) ──► data/export/<groupe>/*.jpg
                                                                                              └─► PhotoPrism / Nextcloud
```

- **Ingestion** : tout fichier JPG/PNG/TIFF/DNG (et autres RAW) déposé dans `data/inbox` apparaît dans la file.
  Les RAW sont développés avec LibRaw (`rawpy`) ; les DNG du Galaxy S25 (« Linear Raw » compressé en JPEG XL, que LibRaw ne lit pas)
  sont décodés par `imagecodecs` puis développés (balance des blancs et matrice du DNG). En dernier recours, l'aperçu JPEG intégré est utilisé et l'interface le signale.
- **Détection automatique** des bords de la photo (OpenCV), 4 poignées pour corriger, redressement de perspective.
- **Métadonnées** : date (partielle acceptée : `1985`, `1985-07`, `1985-07-14`), description, mots-clés, GPS.
- **Export non destructif** : les originaux ne sont jamais touchés.

## Démarrage rapide

```bash
cp .env.example .env
docker compose up -d --build
```

L'interface est sur le port 8000 ; l'administration de Syncthing sur le port 8384.
Sur Android, utilisez **Syncthing-Fork** et partagez le dossier de scans vers `data/inbox`.

## Développement

Prérequis : Python ≥ 3.11, Node.js ≥ 22, `exiftool` (`sudo apt install libimage-exiftool-perl`), GNU Make.

```bash
make install   # venv Python (backend/.venv) + npm ci
make demo      # 3 scans fictifs dans data/inbox (ou déposez vos propres scans, DNG compris)
make dev       # API (rechargement auto) + interface ; Ctrl-C arrête tout
```

L'API écoute sur le port 8000 et l'interface sur le 5173. Pour les changer, créez un `.env.local` (gitignoré) :

```make
override PORT := 8000
override WEB_PORT := 5173
```

`make help` liste toutes les commandes (`start`, `stop`, `logs`, `fmt`, `lint`, `test`, `build`, `check`, `docker-build`).
`make check` (lint + tests + build) est ce que doit lancer la CI.

## Feuille de route

- [x] Boîte d'arrivée, aperçu, détection des bords, export avec EXIF
- [x] Traitement par lot : cases à cocher, mêmes groupe et métadonnées, recadrage automatique
- [ ] Modèles de chemin pour les groupes
- [ ] Réglages du développement RAW (balance des blancs, exposition)
- [ ] Galerie / diaporama (alternative à piGallery2)
- [ ] Authentification

## Licence

[PolyForm Noncommercial 1.0.0](LICENSE) : le code peut être lu, exécuté, modifié et forké librement,
**sauf pour un usage commercial**. Pour une licence commerciale, contactez l'auteur.
