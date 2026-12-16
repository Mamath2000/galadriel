---
title: Comptes et profils
description: Console, profils admin / viewer, invitations et e-mails, mots de passe, sessions, limitation des tentatives et récupération
sidebar_position: 3
---

# Comptes et profils

Reprise du fonctionnement de homelab-manager. **Un compte appartient à une seule instance** ([Architecture
multi-instance](architecture.md#comptes-et-rôles)) : Galadriel ne voit que les comptes de l'instance qu'il sert, et un
identifiant est unique sur tout le serveur. Toute l'API est protégée : sans session, chaque route répond `401`, sauf
l'état de santé, la connexion, l'état de l'authentification et les liens (reçus par e-mail, ou de partage).

## Profils

| Profil | Droits |
|---|---|
| `admin` | Tout : consultation, modification de la bibliothèque, Atelier d'import, fichiers d'origine, comptes |
| `viewer` | Consultation seule de la bibliothèque (années, dossiers, albums, recherche, visionneuse). Ni modification, ni Atelier, ni fichiers d'origine, ni comptes |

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

## Console

La **console** « Gestion des instances » est une application à part (`app/console/`), sur son propre port (8010), réservée
au réseau local : **ne jamais la publier derrière le proxy inverse**. Elle crée les instances et leur propriétaire ; il n'y a
pas de compte intégré.

### Gestionnaires

Un **gestionnaire** se connecte à la console, jamais à une instance ; un compte d'instance ne se connecte jamais à la
console, même avec le même identifiant. Mots de passe, sessions et limitation des tentatives suivent les mêmes règles que
pour les comptes (ci-dessous), avec un cookie distinct, `galadriel_console`. Le premier gestionnaire se crée en ligne de
commande ; son mot de passe temporaire n'est affiché qu'une fois.

```bash
docker compose run --rm console python -m app.console create-manager mathieu   # ou make manager-create MANAGER=mathieu
```

### Écran des instances

| Action | Effet |
|---|---|
| **Nouvelle instance** | Nom, identifiant (proposé d'après le nom, **figé** ensuite : c'est le nom du dossier), propriétaire. Crée l'arborescence, la base et le compte `admin`, puis l'invite par e-mail s'il a une adresse et que l'envoi est réglé ; sinon affiche son mot de passe temporaire une seule fois. Un refus ne laisse rien derrière lui |
| **Renommer** | Change le nom affiché, jamais l'identifiant |
| **Réinitialiser le mot de passe** | Au choix, un [lien par e-mail](#e-mails) ou un mot de passe temporaire pour un propriétaire (ce dernier ferme ses sessions). Les autres comptes sont l'affaire du propriétaire |

La liste donne le propriétaire, le nombre de comptes et de photos, et l'occupation du disque, mesurée en tâche de fond et
gardée 10 minutes. **Le gestionnaire voit des tailles et des nombres, jamais les photos** ni un nom de fichier. Les actions
sont inscrites au **Journal** de la console (table `console_event`), sans aucun secret. La console ne supprime pas
d'instance.

Une instance créée ici est servie aussitôt par Galadriel : son propriétaire se connecte sans redémarrage.

| Route (session de gestionnaire) | Rôle |
|---|---|
| `GET /api/instances` | Instances, propriétaires, nombres, occupation, espace du disque |
| `POST /api/instances` | `{"id", "name", "owner", "owner_name"?, "email"?}` ; renvoie le mot de passe temporaire du propriétaire, ou `null` s'il est invité par e-mail |
| `PATCH /api/instances/{id}` | `{"name"}` |
| `POST /api/instances/{id}/owners/{user_id}/reset-password` | Nouveau mot de passe temporaire |
| `POST /api/instances/{id}/owners/{user_id}/send-link` | Lien par e-mail, ou nouvelle invitation |
| `GET /api/mails`, `POST /api/mails/test` | Réglages (sans le mot de passe) et 100 derniers e-mails ; e-mail de test au gestionnaire connecté |
| `PUT /api/account/email` | Adresse du gestionnaire : `{"email"}`, vide pour l'effacer |
| `GET /api/journal` | Les 200 derniers événements |

### Écran des e-mails

Montre les réglages de l'envoi, en lecture seule (ils sont dans [l'environnement de la
console](configuration.md#e-mails)), ce qui y manque, la panne en cours s'il y en a une, et les e-mails des 90 derniers
jours : type, destinataire, état et erreur, **jamais le contenu**. Chaque gestionnaire y donne son adresse, qui reçoit
l'**e-mail de test** et les alertes (échecs de sauvegarde, avec homelab#462).

### Ligne de commande

Les mêmes actions, dans le conteneur ou avec `make` :

| Commande | Cible make | Effet |
|---|---|---|
| `python -m app.console create-manager <identifiant> [--name …]` | `make manager-create MANAGER=… [NAME=…]` | Crée un gestionnaire et affiche son mot de passe temporaire |
| `python -m app.console reset-manager <identifiant>` | `make manager-reset MANAGER=…` | Nouveau mot de passe temporaire d'un gestionnaire ; ses sessions sont fermées |
| `python -m app.console create-instance <id> --owner <compte> [--name …] [--owner-name …] [--email …]` | `make instance-create ID=… OWNER=… [NAME=…] [EMAIL=…]` | Crée une instance et son propriétaire |
| `python -m app.console list` | `make instance-list` | Instances du registre et nombre de comptes |
| `python -m app.console reset-password <compte>` | `make account-reset ACCOUNT=…` | Nouveau mot de passe temporaire d'un compte d'instance, quel que soit son profil |

Le propriétaire crée ensuite les autres comptes depuis **Administration › Comptes**. Les identifiants de compte et les
adresses e-mail sont uniques sur tout le serveur ; le numéro interne d'un compte supprimé n'est jamais réattribué (une
trace oubliée dans une base d'instance ne passe pas à un nouveau compte).

## E-mails

Si l'envoi est [réglé](configuration.md#e-mails) et que le compte a une adresse :

| E-mail | Quand | Effet |
|---|---|---|
| **Invitation** | création d'un compte avec une adresse | Le compte n'a pas de mot de passe et ne peut pas se connecter avant que la personne ait choisi le sien (lien valable **7 jours**) |
| **Nouveau mot de passe** | « Mot de passe oublié » sur la page de connexion, ou **Réinitialiser › Envoyer un lien** par un administrateur | Lien valable **1 heure**. Le mot de passe actuel reste valable tant que le lien n'a pas servi ; ensuite toutes les sessions sont fermées |
| **Partage reçu** | un partage actif est ouvert à un compte activé | Une seule fois par personne et par partage ; le lien mène à la galerie, avec connexion |
| **Nouvelle connexion** | connexion depuis un navigateur que le compte n'a jamais utilisé, sauf la toute première | Donne la date, le navigateur et l'adresse IP |
| **Mot de passe changé** | changement par la personne ou par un lien | Pas au remplacement d'un mot de passe temporaire |

- **Un lien ne sert qu'une fois.** Définir un mot de passe ou changer l'adresse du compte annule tous les liens en cours.
  Le jeton n'est jamais gardé (seulement son empreinte) et n'est dans aucun journal.
- **« Mot de passe oublié » répond toujours la même chose**, que l'adresse soit connue ou non. Trois demandes par adresse
  e-mail, puis une par heure ; au-delà de cinq demandes en 15 minutes, une adresse IP reçoit `429`. Une personne invitée
  qui n'a pas encore activé son compte reçoit une nouvelle invitation.
- Un navigateur est reconnu par le cookie `galadriel_browser` (400 jours), qui ne donne aucun droit. Effacer ses cookies ou
  utiliser une fenêtre privée déclenche donc une alerte.
- Un **gestionnaire** qui a perdu son mot de passe passe par la [ligne de commande](#ligne-de-commande), pas par un e-mail.

| Route (sans session) | Rôle |
|---|---|
| `POST /api/auth/forgot` | `{"email"}` ; toujours `{"ok": true}` |
| `POST /api/auth/link` | `{"token"}` : à qui est ce lien ; ne le consomme pas ; `403 invalid_link` s'il est expiré ou a servi |
| `POST /api/auth/link/password` | `{"token", "password"}` : définit le mot de passe, consomme le lien et connecte |

`POST /api/users/{id}/send-link` (admin) envoie un lien ou une nouvelle invitation : `409 no_email` sans adresse,
`409 mail_disabled` si l'envoi n'est pas réglé.

## Mots de passe

Sans e-mail, créer un compte génère un mot de passe temporaire, affiché **une seule fois** avec un
bouton pour le copier ; l'admin le transmet. **Réinitialiser** le propose toujours, à côté du lien par e-mail. À la connexion avec ce mot de passe, l'utilisateur doit en choisir un nouveau
avant toute autre action. Une réinitialisation par mot de passe temporaire ferme aussi les sessions ouvertes du compte.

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
session se termine après **12 h** sans utilisation et dans tous les cas **7 jours** après la connexion. Une requête qui modifie quelque chose et que le navigateur dit venir d'un autre site est refusée.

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
