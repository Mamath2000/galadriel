# Galadriel

Recadrage, métadonnées EXIF/XMP et classement de photos anciennes numérisées avec un téléphone.
Back **FastAPI** (`backend/`), front **React + Vite + TypeScript** (`frontend/`). Licence PolyForm Noncommercial 1.0.0.

## Principes

- **Non destructif** : les originaux ne sont jamais modifiés ni écrasés. L'ouverture d'un lot les **déplace** de la boîte
  d'arrivée (`GALADRIEL_INBOX`) vers l'atelier (`GALADRIEL_ATELIER`), sans écraser (renommage en cas de conflit).
  L'exécution du plan écrit les JPEG finaux dans `GALADRIEL_LIBRARY/<YYYY>/<YYYY-MM-DD - Label>/` et déplace les originaux,
  RAW compris, ainsi que les JSON dans `GALADRIEL_ARCHIVE`.
- Les coins de recadrage sont **normalisés (0..1)**, ordre HG, HD, BD, BG ; l'image entière = pas de coins.
  `crop_ratio` verrouille un cadre rectangulaire (1:1, 4:3, 3:2 ou 16:9) ; dans ce mode, on déplace ou redimensionne
  le cadre sans déformer sa proportion.
- L'EXIF d'origine est **effacé** (`exiftool -all=`) puis seules les métadonnées saisies sont écrites.
- Le nom de groupe vient de l'utilisateur : toujours le passer par `service.safe_group` (pas de `..`).
- **Atelier d'import = fichiers, pas de tables** (`app/atelier/`, `GALADRIEL_ATELIER`) : un JSON à côté de chaque photo,
  `plan.json` pour les groupes ; un JSON illisible est signalé, jamais écrasé ; écriture atomique. La base reste un index
  reconstructible de la bibliothèque. Groupe = `<YYYY>/<YYYY-MM-DD - Label>` (`xx` si mois / jour inconnu, année obligatoire).
- Les photos sont identifiées par un hash de leur chemin relatif, jamais par un chemin fourni par le client.

## Commandes

`make help` liste tout. `make install`, `make dev` (API + interface), `make demo` (scans fictifs), `make check` (lint + tests + build).
Back : venv `backend/.venv`, ruff (format + règles) et pytest. Front : `tsc` et vite.
`exiftool` doit être installé ; les tests d'export sont ignorés sans lui.

## Ports

Les ports (API 8000, interface 5173) sont figés dans `.env.local` (gitignoré, `override`) : ne jamais les passer en ligne
de commande à `make dev` / `make start`. Si un port est déjà utilisé, s'arrêter, indiquer quel processus l'occupe
(`ss -ltnp`) et demander à l'utilisateur plutôt que d'en prendre un autre.
