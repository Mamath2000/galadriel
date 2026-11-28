---
title: Interface
description: Écrans de consultation de Galadriel - Explorer, chronologie, recherche, dossiers et tags
sidebar_position: 5
---

# Interface

Thème sombre, une barre du haut commune : les vues (Explorer, Chronologie, Dossiers, Albums), la recherche et le bouton
**Importer**. Chaque écran a sa propre adresse (`#/…`), qu'on peut mettre en favori ou partager ; le retour arrière du
navigateur fonctionne.

| Écran | Adresse | Contenu |
|---|---|---|
| Explorer | `#/explorer` | Décennies puis années : 4 photos, nombre de photos, frise des 12 mois. Sur grand écran, chaque année est à sa place dans la décennie (une année manquante laisse un vide) |
| Mois d'une année | `#/explorer/1977` | Les 12 mois (vides en pointillés), plus « Mois inconnu » pour les photos datées de l'année seulement |
| Chronologie | `#/chronologie/1977[/7][?filtre=…]` | Voir ci-dessous |
| Recherche | `#/recherche?q=…` | Ce que la requête a compris, suggestions (années, dossiers, tags), photos trouvées. Syntaxe : [Recherche](bibliotheque.md#recherche) |
| Dossiers | `#/dossiers`, `#/dossier/<id>` | Voir ci-dessous |
| Tag | `#/tag/<id>` | Photos d'un tag |
| Date à préciser | `#/a-dater` | Photos sans date |
| Importer | `#/importer` | Boîte d'arrivée, recadrage, métadonnées, export (en attendant l'assistant d'import) |

La colonne de gauche donne le nombre de photos, de favoris et de photos sans date, les albums, et le bouton
**Mettre à jour l'index** (scan de la bibliothèque, avec sa progression).

## Dossiers

- **Arborescence** à gauche, repliable (les dossiers dépliés sont mémorisés dans le navigateur) ; le dossier courant
  et ses parents sont dépliés. Chaque dossier affiche son nombre de photos, sous-dossiers compris.
- **Fil d'Ariane**, nom du dossier, étendue des dates, nombre de photos et de sous-dossiers.
- **Tags du dossier** : les tags de ses photos (sous-dossiers compris) avec leur nombre. « × » retire le tag de toutes
  les photos du dossier (après confirmation), « + tag » ou **Taguer tout le dossier** l'ajoute à toutes.
- **Sous-dossiers** en cartes (4 photos), puis les **photos** du dossier, sous-dossiers compris : taille réglable
  (5 crans), tri par date ou par nom, réglages mémorisés dans le navigateur.
- **Sélection** : case en haut à gauche de chaque photo (Maj+clic : toute la plage), puis barre d'actions :
  **Ajouter un tag**, Tout sélectionner, Désélectionner. « Modifier la date et le lieu » arrive avec la
  modification par lot.

Un tag a un nom et une catégorie (thème, personne, lieu) ; un tag existant proposé à la saisie reprend sa catégorie.
**Les tags sont écrits dans les fichiers** : voir [Écriture des tags](bibliotheque.md#écriture-des-tags).

## Chronologie

Les photos d'une année, **par mois puis par dossier** (l'événement : « 1977 - Noël · du 24 au 26 décembre · 18 photos »).

- **Mois inconnu** en tête : les photos datées de l'année seulement.
- **Frise** à droite : les mois et leur densité ; le mois à l'écran est signalé par une bulle, un clic y mène.
- **Années** : précédente et suivante dans l'en-tête, toutes les années dans la colonne de gauche.
- **Filtres** (gardés dans l'adresse, appliqués aussi aux comptes et à la frise) :

| Filtre | `?filtre=` | Photos |
|---|---|---|
| Avec lieu | `lieu` | un lieu saisi ou des coordonnées GPS |
| Date à préciser | `a-preciser` | date connue à l'année ou au mois seulement |
| Favoris | `favoris` | favorites |

Chargement progressif : un mois n'est chargé qu'à l'approche de l'écran, par pages de 200 photos, et sa hauteur est
estimée d'ici là. La frise mène donc directement à décembre sans tout charger, même avec plusieurs milliers de photos
dans l'année.
