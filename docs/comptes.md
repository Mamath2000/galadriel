---
title: Comptes et profils
description: Premier démarrage, profils admin / viewer, mots de passe temporaires, sessions, limitation des tentatives et récupération
sidebar_position: 3
---

# Comptes et profils

Reprise du fonctionnement de homelab-manager. Toute l'API est protégée : sans session, chaque route répond `401`, sauf
l'état de santé, la connexion et l'état de l'authentification.

## Profils

| Profil | Droits |
|---|---|
| `admin` | Tout : consultation, modification de la bibliothèque, Atelier d'import, fichiers d'origine, comptes |
| `viewer` | Consultation seule de la bibliothèque (années, dossiers, albums, recherche, visionneuse). Ni modification, ni Atelier, ni fichiers d'origine, ni comptes |
| `superadmin` | Compte intégré du premier démarrage : il ne gère que les comptes (liste, création, réinitialisation) |

**Les droits sont vérifiés par le serveur sur chaque requête** : l'interface ne fait que masquer ce qui n'est pas autorisé.
Chaque route de l'API est classée dans `backend/app/auth/policy.py` ; **tout ce qui n'est pas classé est refusé,
administrateur compris**, et un test échoue tant qu'une route n'a pas de niveau.

Un `viewer` ne voit que la bibliothèque en lecture, **et seulement ce qui lui est ouvert** : voir [Périmètre de
visibilité](#périmètre-de-visibilité).

## Périmètre de visibilité

Un compte `viewer` reçoit, d'un administrateur, des **dossiers** (sous-dossiers compris) et / ou des **tags**
(Administration › Comptes › **Périmètre**). Il voit les photos de ses dossiers **et** celles qui portent ses tags ; le
reste n'existe pas pour lui. **Sans aucun dossier ni tag, il ne voit rien** (c'est le réglage par défaut d'un nouveau
compte) ; un administrateur voit toujours tout. Le dossier racine ouvre toute la bibliothèque.

Le filtre est appliqué **côté serveur**, à chaque requête qui touche des photos :

| Ce qui est filtré | Comment |
|---|---|
| Listes de photos, chronologie, dossiers, albums, recherche | Seules les photos visibles ; les comptes (années, mois, dossiers, tags) ne comptent qu'elles |
| Dossiers | Un dossier sans photo visible n'est pas listé ; ses parents le sont, comme chemin |
| Tags | Seuls ceux de ses photos, comptés sur ses photos ; une règle d'album ne nomme pas un tag qu'il ne voit pas |
| Albums | Seuls ceux qui contiennent au moins une photo visible |
| Détail d'une photo, miniature, image | `404` hors périmètre, **même en devinant l'identifiant** (comme si la photo n'existait pas) |
| Suggestions de recherche | Dossiers et tags de ses photos seulement |
| Avancement du scan | Un viewer ne voit pas les chiffres de la bibliothèque, seulement « en cours » |

Un changement de périmètre vaut **tout de suite**, sans nouvelle connexion. Le périmètre suit le dossier ou le tag qu'il
nomme : si l'un disparaît de l'index, le périmètre se **réduit** (il ne s'élargit jamais tout seul). Chaque
changement est inscrit à l'audit (table `audit_event`).

| Route | Rôle |
|---|---|
| `GET` / `PUT /api/users/{id}/scope` (admin) | Lire / remplacer le périmètre d'un viewer : `{"folders": [ids], "tags": [ids]}` ; la réponse donne le nombre de photos visibles ; `409` pour un administrateur |
| `GET /api/account/scope` | Pour l'interface : le compte est-il restreint, et combien de photos voit-il |

## Partages

Un **partage** ouvre des dossiers (sous-dossiers compris) et / ou des tags **en lecture seule** à des comptes `viewer` nommés
et, en option, à qui connaît un **lien secret** (Partages, menu du haut, administrateur seulement).

| Réglage | Effet |
|---|---|
| Périmètre | dossiers **et** tags, au moins un ; aperçu du nombre de photos avant création |
| Personnes | comptes `viewer` nommés ; chacun ne voit que ses partages (`GET /api/shares/mine`) |
| Lien secret | facultatif, jeton long ; mot de passe (6 caractères au moins) et date d'expiration facultatifs |
| Téléchargement | JPEG en pleine taille ; jamais les RAW ni les originaux ; refusé par défaut |
| Lieu exact | « masqué » : plus de coordonnées GPS, ni dans les réponses ni dans les fichiers servis (copie sans GPS) |
| Expiration, actif | l'expiration prend effet à la fin du jour choisi, à l'heure locale du serveur (`TZ`) ; un partage expiré ou désactivé ne s'ouvre plus ; l'administrateur peut toujours le consulter (aperçu) |
| Révoquer | supprime le partage, ses accès, son lien et les ouvertures en cours, tout de suite |

- **Le périmètre d'un partage ouvre ses photos quel que soit le périmètre de compte de la personne** : un viewer sans
  périmètre propre voit quand même ses partages.
- **Le jeton du lien n'est jamais gardé** (seulement son empreinte), n'est montré qu'à la création ou au
  renouvellement, et n'apparaît ni dans les journaux ni dans l'audit : le lien est `/#/partage/<jeton>`, et la partie
  après `#` n'est jamais envoyée au serveur ; l'ouverture (`POST /api/shared/open`) le reçoit dans le corps.
  Un nouveau lien ou une suppression du lien ferme les ouvertures en cours. Les essais ratés sont limités par adresse.
- La consultation d'un partage (`/api/shared/{id}/…`) est la même que celle de la bibliothèque, **sans ses routes d'écriture**,
  sans albums ni favoris, limitée au périmètre du partage (`404` hors périmètre). Accès : administrateur, compte nommé,
  ou cookie d'un lien secret encore valable, contrôlés à chaque requête.
- Audit (table `audit_event`) : création, modification, révocation, lien, et accès (au plus un par heure et par partage).

### Galerie du destinataire

Une consultation en lecture seule, limitée au partage, sans la navigation de l'application. Les adresses sont dans
[Interface](interface.md#galerie-de-partage).

- **Compte nommé** : « Mes partages » dans la barre du haut ; un viewer sans périmètre propre y arrive directement.
- **Lien secret** : aucun compte. L'adresse garde le jeton, un favori ou un rechargement rouvre le partage (mot de passe
  redemandé s'il y en a un) ; une ouverture expirée est renouvelée toute seule.
- **Dossiers** (arborescence, fil d'Ariane, sous-dossiers, mosaïque, tri, taille), **années** puis mois (y compris
  « mois inconnu » et « sans date ») et **recherche**. Ni tags à parcourir, ni albums, ni favoris.
- **Visionneuse** sans aucune modification : balayage ou flèches, **Télécharger** photo par photo si le partage
  l'autorise. Aucun chemin de fichier, RAW ni original ; lieu exact masqué si le partage le demande.
- Le créateur du partage n'est jamais montré. Un administrateur ouvre l'aperçu avec **Voir la galerie** (écran Partages).

## Premier démarrage

Sur une base sans compte, l'application crée le compte `superadmin` et écrit son mot de passe **à usage unique** dans ses
journaux :

```bash
docker compose logs galadriel
```

On se connecte avec, puis on crée les comptes depuis **Administration › Comptes**. Ce mot de passe est valable 24 h et
n'est invalidé qu'une fois qu'un compte a choisi son propre mot de passe. Il n'est écrit qu'**une fois** : un redémarrage
ne le change pas (les journaux le rappellent sans le réafficher). Perdu ou expiré, en émettre un nouveau :

```bash
docker compose exec galadriel python -m app.auth superadmin
```

Un redémarrage n'en émet un nouveau que si le précédent a expiré. `GALADRIEL_RESET_SUPERADMIN=true` en demande un au
démarrage (valable 15 min) : à retirer ensuite.

## Mots de passe

Créer un compte ou **réinitialiser son mot de passe** génère un mot de passe temporaire, affiché **une seule fois** avec un
bouton pour le copier ; l'admin le transmet. À la connexion avec ce mot de passe, l'utilisateur doit en choisir un nouveau
avant toute autre action. Une réinitialisation ferme aussi les sessions ouvertes du compte.

Un mot de passe choisi par l'utilisateur doit :

- faire au moins **12 caractères** ;
- ne pas figurer dans la liste des mots de passe divulgués embarquée (environ 73 000 mots de passe tirés des listes
  publiques de [SecLists](https://github.com/danielmiessler/SecLists), licence MIT, comparés sans tenir compte de la
  casse) ;
- être différent de l'identifiant.

Ces règles ne s'appliquent qu'aux **nouveaux** mots de passe. Les mots de passe sont stockés en scrypt, jamais en clair.
Changer son mot de passe ferme ses autres sessions.

Garde-fous : on ne peut ni supprimer son propre compte, ni supprimer ou rétrograder le dernier `admin`. Changer le profil
d'un compte le déconnecte. L'identifiant est toujours en minuscules (`Alice` et `alice` désignent le même compte).

## Sessions

Cookie `galadriel_session`, `HttpOnly` et `SameSite=Strict` ; le serveur ne conserve que l'**empreinte** du jeton. Une
session se termine après **12 h** sans utilisation et dans tous les cas **7 jours** après la connexion (celle du superadmin :
15 minutes). Une requête qui modifie quelque chose et que le navigateur dit venir d'un autre site est refusée.

Dans **Mon compte**, chacun voit ses sessions ouvertes (navigateur, adresse, dernière utilisation) et peut en fermer une.
Le sondage de l'état d'indexation par l'interface ne prolonge pas la session.

## Tentatives de connexion

Le serveur compte les **échecs** de connexion de trois façons :

| Compteur | Seuil | Effet |
|---|---|---|
| un compte depuis une adresse IP | 5 échecs | refus de 2 s, qui double à chaque nouvel échec (15 min au plus) |
| une adresse IP, tous comptes confondus | 20 échecs en 15 min | refus de 15 min pour cette adresse |
| un compte, toutes adresses confondues | 50 échecs en 1 h | ralentissement (2 s, doublé, 5 min au plus) |

Un refus répond `429` avec l'en-tête `Retry-After`. Le dernier compteur ne fait que ralentir : un tiers qui tape de faux mots
de passe ne peut pas bloquer durablement le compte d'un admin. Une adresse IPv6 compte pour son préfixe `/64`. Les compteurs
sont en mémoire : **redémarrer l'application les remet à zéro**.

## Derrière un proxy inverse

| Variable | Rôle |
|---|---|
| `GALADRIEL_TRUST_PROXY` | Adresse **exacte** du proxy. Seul ce client peut dicter l'adresse (`X-Forwarded-For`) et le schéma (`X-Forwarded-Proto`) ; sans elle, ces en-têtes sont ignorés |
| `GALADRIEL_COOKIE_SECURE` | `true` force l'attribut `Secure` (la connexion ne marche alors qu'en https), `false` ne le pose jamais. Vide : selon la requête |
| `GALADRIEL_SESSION_IDLE_HOURS` | Fin d'une session sans utilisation (défaut 12) |
| `GALADRIEL_SESSION_DAYS` | Fin absolue d'une session (défaut 7) |

Exposer l'application hors du réseau local suppose https devant elle : sans cela, le mot de passe et le cookie circulent en
clair.

## Ce qui n'existe pas encore

Écran du journal d'audit, double authentification et clés d'API : voir les tickets correspondants.
