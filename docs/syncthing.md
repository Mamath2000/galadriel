---
title: Syncthing et téléphone
description: Recevoir les scans du téléphone dans la boîte d'arrivée de chaque instance
sidebar_position: 9
---

# Syncthing et téléphone

Syncthing copie les dossiers de scans du téléphone dans la **boîte d'arrivée** de l'instance
(`GALADRIEL_DATA/inbox/<id>/`), où l'[atelier](atelier.md) la reprend. Il ne voit que les boîtes d'arrivée, jamais une
bibliothèque.

```text
Téléphone (Envoi seul) ──Syncthing──► serveur (Réception seule) ──► inbox/<instance>/<compte> - <dossier>/ ──► atelier
```

**Qui fait quoi** (homelab#471) :

- le **gestionnaire** relie la console au serveur Syncthing (adresse et clé de l'API, [Configuration](configuration.md#syncthing)) ;
  il n'active rien pour personne ;
- le **propriétaire** d'une instance active ou coupe la synchro de son instance, écran **Réglages › Téléphones** ;
- le propriétaire et les **opérateurs** y déclarent **leur** téléphone (son identifiant Syncthing) et ses dossiers ;
- la **console** applique ces demandes à Syncthing, toute seule, en quelques secondes.

Chaque dossier déclaré devient un dossier Syncthing `galadriel.<instance>.<n>` en **Réception seule**, partagé avec ce
seul téléphone, rangé dans `inbox/<instance>/<compte> - <dossier>/` : un **lot** de l'atelier, auquel s'ajoutent les
scans suivants. Un téléphone ne voit donc que ce qu'il a lui-même envoyé.

Règles : un téléphone ne sert qu'**une** instance ; plusieurs dossiers d'un même téléphone vers une instance sont
possibles (5 au plus) ; 10 téléphones au plus par instance. Chaque nouveau téléphone est signalé par e-mail aux
propriétaires de l'instance. Couper la synchro retire les dossiers de Syncthing ; la boîte d'arrivée ne change pas.

## 1. Côté serveur (gestionnaire, une fois)

Le service `syncthing` est dans `docker-compose.yml` et `compose.unraid.yml` (`galadriel-syncthing`, image
`syncthing/syncthing:2`). Il monte **un seul** dossier de données, `GALADRIEL_DATA/inbox`, sous `/var/syncthing/inbox` :
plus de ligne de volume à ajouter par instance.

| Port | Rôle | Exposition |
|---|---|---|
| 8384/tcp | Interface d'administration et API | **Réseau local / VPN seulement**, jamais derrière NPM ; la console passe par le réseau du compose |
| 22000/tcp et udp | Synchronisation (protocole propre à Syncthing, pas du HTTP) | Aucune ouverture nécessaire (voir [Réseau](#réseau)) |

1. Créer `syncthing.env` à côté du compose ([Configuration](configuration.md#syncthing)) : adresse de l'API, la clé, et
   `STGUIAPIKEY` (la même clé) pour Syncthing. Sur Unraid, reporter aussi à la main les modifications de
   `compose.unraid.yml` (`make publish` n'y change que l'empreinte de l'image), puis `docker compose up -d`.
2. Ouvrir `http://<serveur>:8384` et **définir un mot de passe** d'administration (Actions → Paramètres → Interface
   graphique).
3. Console, écran **Syncthing** : **Tester et appliquer**. La console lit l'ID du serveur, vérifie que Syncthing voit bien
   la boîte d'arrivée (dossier témoin `inbox/.galadriel-mount`), coupe l'ouverture de port par UPnP, puis applique l'état
   de toutes les instances. Elle recommence toute seule au démarrage et toutes les heures : une modification faite à la
   main dans l'interface de Syncthing sur un dossier `galadriel.*` est défaite.

Les fichiers reçus appartiennent à l'utilisateur d'Unraid (`PUID`/`PGID`, 99:100 par défaut), le même que Galadriel : sans
cela, l'ouverture d'un lot ne pourrait pas les déplacer.

## 2. Dans Galadriel

1. Propriétaire : **Réglages › Téléphones**, cocher « Recevoir les scans ». L'écran affiche l'**identifiant du serveur**.
2. Chacun, pour son téléphone : **Déclarer mon téléphone** avec son identifiant (Syncthing-Fork : menu → Afficher l'ID),
   puis **Ajouter un dossier** (« Scans », par exemple). L'écran montre l'ID du dossier Syncthing et le nom du lot.

## 3. Côté téléphone (Android)

1. Installer **Syncthing-Fork** (F-Droid, ou le Play Store).
2. Ajouter l'appareil serveur (bouton + → Ajouter un appareil, identifiant affiché par Galadriel).
3. Une fois la console passée, le serveur **propose** le dossier `galadriel.<instance>.<n>` au téléphone : l'accepter,
   choisir le dossier des scans sur le téléphone, type **Envoi seul**. (Sans proposition : ajouter le dossier à la main
   avec cet ID, partagé avec le serveur.)
4. Réglages de Syncthing-Fork : démarrer au lancement de l'appareil, et choisir les conditions d'exécution (Wi-Fi seul,
   ou aussi les données mobiles ; pendant la charge ou non).

**Envoi seul côté téléphone, Réception seule côté serveur, toujours** : l'ouverture d'un lot *déplace* les fichiers hors de
la boîte d'arrivée ; avec un partage dans les deux sens, cette suppression remonterait au téléphone.

## Réseau

Le protocole de Syncthing n'est pas du HTTP : NPM ne peut pas le relayer (seule l'interface 8384 est du HTTP, et elle ne
doit pas être publiée). La synchro ne dépend donc ni de l'adresse publique de Galadriel ni du VPN :

- **Sur le Wi-Fi de la maison** : découverte locale ou adresse directe `tcp://<serveur>:22000`, rien à configurer.
- **Hors du Wi-Fi** : aucun port n'est ouvert. Les deux appareils se joignent par la **découverte globale** et les **relais
  publics** de Syncthing, laissés activés (Paramètres → Connexions). Le contenu reste chiffré de bout en bout ; seules les
  métadonnées de connexion (identifiant d'appareil, adresses IP) passent par les serveurs publics. C'est lent, mais
  suffisant pour des scans. Alternative sans serveur public : le téléphone sur le VPN, et l'adresse
  `tcp://<ip du serveur>:22000` sur l'appareil serveur.

## Ce qui arrive dans l'atelier

- Les fichiers en cours de transfert (`.syncthing.*.tmp`) et ceux modifiés depuis moins de 30 s sont **laissés** et repris à
  l'ouverture suivante.
- Un dossier du téléphone = un lot « `<compte> - <dossier>` ». Ouvert, il est vidé mais reste en place (Syncthing en a
  besoin) et disparaît de la liste jusqu'aux scans suivants, qui s'ajoutent au même lot de l'atelier.
- Les sous-dossiers d'un dossier du téléphone sont signalés et laissés en place : un dossier du téléphone par lot.
- **Une photo effacée du téléphone avant l'ouverture du lot disparaît aussi de la boîte d'arrivée** (choix assumé).
- **HEIC n'est pas pris en charge** : configurer l'application de scan du téléphone pour produire du JPEG, ou du DNG.
- Un e-mail quotidien prévient le propriétaire quand des photos attendent (case dans **Mon compte**, homelab#472).

## Vérifier et dépanner

| Symptôme | Cause probable |
|---|---|
| « La synchro n'est pas encore réglée sur ce serveur » | `syncthing.env` absent, ou la console n'a pas encore joint Syncthing (écran Syncthing de la console) |
| Console : « Syncthing ne voit pas …/.galadriel-mount » | Le volume `GALADRIEL_DATA/inbox` manque au service `syncthing` : sans lui, les scans arriveraient dans le conteneur et seraient perdus |
| Console : « clé de l'API refusée » | `GALADRIEL_SYNCTHING_API_KEY` et `STGUIAPIKEY` différents ; corriger `syncthing.env` puis `docker compose up -d` |
| Le dossier reste « Non synchronisé » ou « Déconnecté » | Appareil serveur non ajouté sur le téléphone, ID de téléphone mal déclaré, dossier pas accepté sur le téléphone, ou relais désactivés (hors Wi-Fi) |
| Le serveur affiche des « éléments modifiés localement » | Normal en Réception seule : les fichiers déplacés vers l'atelier n'existent plus dans le dossier. Ne **pas** utiliser « Annuler les modifications locales », qui les recopierait dans la boîte d'arrivée |
| Fichiers en double dans l'atelier | Un fichier déjà déplacé a été modifié sur le téléphone (il revient), ou « Annuler les modifications locales » a été utilisé |
| Erreur d'écriture dans `inbox` | `PUID`/`PGID` du service `syncthing` différents de ceux du propriétaire de `GALADRIEL_DATA_DIR` |

Test de bout en bout : déposer une photo dans le dossier du téléphone, attendre qu'elle apparaisse dans
`inbox/<id>/<compte> - <dossier>/`, puis ouvrir le lot dans l'interface de Galadriel (étape Lots).

## API de Syncthing utilisée par la console

Documentation officielle, `/rest/config/*` depuis Syncthing 1.12, vérifié dans le code de la 2.x. Clé par l'en-tête
`X-API-Key` ; aucune redirection suivie.

| Besoin | Appel |
|---|---|
| ID du serveur, version | `GET /rest/system/status` (`myID`), `GET /rest/system/version` |
| Montage de la boîte d'arrivée | `GET /rest/system/browse?current=/var/syncthing/inbox/.galadriel-mount` |
| Pas d'UPnP | `PATCH /rest/config/options` `{"natEnabled": false}` |
| Appareils | `GET` / `POST /rest/config/devices`, `DELETE /rest/config/devices/{id}` |
| Dossiers | `GET` / `POST /rest/config/folders`, `DELETE /rest/config/folders/{id}` |

Deux comportements de Syncthing guident l'ordre des appels : un appareil non déclaré est retiré d'un dossier **sans
erreur** (d'où l'appareil d'abord, puis une relecture du dossier) ; un `POST` de dossier part des valeurs par défaut et
range l'objet sous l'`id` du corps.
