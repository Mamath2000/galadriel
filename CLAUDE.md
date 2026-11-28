# Galadriel

Recadrage, métadonnées EXIF/XMP et classement de photos anciennes numérisées avec un téléphone.
Back **FastAPI** (`backend/`), front **React + Vite + TypeScript** (`frontend/`). Licence PolyForm Noncommercial 1.0.0.

## Principes

- **Non destructif** : les originaux de la boîte d'arrivée (`GALADRIEL_INBOX`) ne sont jamais modifiés ni supprimés.
  L'export écrit un nouveau JPEG dans `GALADRIEL_EXPORT/<groupe>/`.
- Les coins de recadrage sont **normalisés (0..1)**, ordre HG, HD, BD, BG ; l'image entière = pas de coins.
- L'EXIF d'origine est **effacé** (`exiftool -all=`) puis seules les métadonnées saisies sont écrites.
- Le nom de groupe vient de l'utilisateur : toujours le passer par `service.safe_group` (pas de `..`).
- Les photos sont identifiées par un hash de leur chemin relatif, jamais par un chemin fourni par le client.

## Commandes

- Back : `cd backend && pip install -e '.[dev]' && pytest` ; lancement : `uvicorn app.main:create_app --factory`.
- Front : `cd frontend && npm install && npm run dev` (proxy `/api` vers `GALADRIEL_API`) ; `npm run build` vérifie les types.
- `exiftool` doit être installé (`libimage-exiftool-perl`) ; les tests d'export sont ignorés sans lui.

## Ports

Ne pas changer un port sans le dire : si un port est déjà utilisé, s'arrêter, indiquer quel processus l'occupe
(`ss -ltnp`) et demander à l'utilisateur plutôt que d'en prendre un autre.
