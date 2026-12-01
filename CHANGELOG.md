# Changelog

Format inspiré de [Keep a Changelog](https://keepachangelog.com/fr/1.1.0/). L'historique complet est dans git et les tags `v*`. La section « Non publié » liste ce qui suit la dernière version promue en prod : `make docker-promote` la renomme en version et en fait les notes de la release GitHub.

## Non publié

### Ajouté

- **Base de données** : SQLite via SQLAlchemy et Alembic, avec migrations versionnées, sauvegarde et réimport des albums et favoris (`make db-export`, `db-import`, `db-rebuild`). La base n'est qu'un index reconstructible de la bibliothèque. (homelab#392)
- **Scanner de la bibliothèque** : indexation incrémentale et reprenable du répertoire (EXIF, XMP, chemin), miniatures préparées à l'avance (`make scan`). (homelab#393)
- **API de consultation** : comptes par décennie, année et mois, liste paginée, dossiers, tags, recherche, détail d'une photo, image complète ; banc d'essai sur 50 000 photos (`make bench`). (homelab#394)
- **Interface de consultation** : Explorer (décennies, années, mois), chronologie d'une année avec frise des mois, Dossiers (arborescence, sous-dossiers, sélection), visionneuse (navigation, frise, informations modifiables, favori), Albums (règles sur des tags, aperçu). (homelab#395, homelab#396, homelab#397, homelab#398, homelab#399)
- **Atelier d'import** : ouverture d'un lot (boîte d'arrivée vers l'atelier), un JSON par photo et un plan des groupes, écrans Lots et Vérifier, regrouper et revoir un groupe, exécution du plan (rendu, renommage, bibliothèque, archive des originaux). (homelab#408, homelab#409, homelab#410, homelab#412, homelab#413)
- **Coordonnées GPS des lieux** : GeoNames hors ligne, importé dans l'index (`make geonames-import`). (homelab#414)
- **RAW Samsung** : les DNG du Galaxy S25 (« Linear Raw » en JPEG XL, illisibles par LibRaw) sont décodés et développés ; repli sur l'aperçu intégré. (homelab#384)
- **Détection des diapositives** : cadre noir, rectangle droit sans perspective, mode automatique, papier ou diapositive, rotation de 90°. (homelab#385)
- **Outillage** : `Makefile` (`make help`), CI (`make check`, `make audit`, gitleaks), Dependabot, version lue dans `backend/pyproject.toml`. (homelab#382)
- **Build, release et publication** : `make docker-release` (patch, minor, major) construit l'image multi-architecture (amd64 et arm64) avec SBOM et provenance, la publie sur Docker Hub en canal dev (`mathmath350/galadriel`) et pose le tag git ; `make docker-promote` la republie sous `X.Y.Z` et `latest` et crée la release GitHub à partir de ce changelog ; `make publish` épingle l'image par son empreinte dans le compose du serveur Unraid et relance la stack ; `make docker-direct` contourne Docker Hub par ssh. Compose de référence `compose.unraid.yml` : utilisateur `99:100`, système de fichiers en lecture seule, aucune capacité Linux. L'image tourne avec n'importe quel uid et porte un contrôle de santé. Voir [Développement](docs/developpement.md#release). (homelab#391)
