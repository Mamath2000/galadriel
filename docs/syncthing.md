---
title: Syncthing et téléphone
description: Recevoir les scans du téléphone dans la boîte d'arrivée de chaque instance
sidebar_position: 9
---

# Syncthing et téléphone

Syncthing copie le dossier de scans du téléphone vers la **boîte d'arrivée** (`instances/<id>/inbox/`) de l'instance, où
l'[atelier](atelier.md) la reprend. Il n'a aucun lien avec l'application : il ne voit que les boîtes d'arrivée, jamais une
bibliothèque.

```text
Téléphone (Envoi seul) ──Syncthing──► serveur (Réception seule) ──► instances/<id>/inbox/ ──► atelier
```

Un dossier Syncthing par instance, un appareil téléphone par personne : chacun n'envoie que dans sa propre boîte.

## 1. Côté serveur

Le service `syncthing` est dans `docker-compose.yml` et dans `compose.unraid.yml` (`galadriel-syncthing`). Il publie :

| Port | Rôle | Exposition |
|---|---|---|
| 8384/tcp | Interface d'administration | **Réseau local / VPN seulement**, jamais derrière NPM |
| 22000/tcp et udp | Synchronisation (protocole propre à Syncthing, pas du HTTP) | Aucune ouverture nécessaire (voir [Réseau](#réseau)) |

1. Ajouter, pour chaque instance, la ligne de volume au service `syncthing` (voir les commentaires du compose), puis
   `docker compose up -d` :

   ```yaml
   - ${GALADRIEL_DATA_DIR:-/mnt/user/galadriel}/instances/<id>/inbox:/var/syncthing/inbox/<id>
   ```

   Sur Unraid, le compose du serveur est une copie : y reporter la modification de `compose.unraid.yml` à la main
   (`make publish` n'y change que l'empreinte de l'image).
2. Ouvrir `http://<serveur>:8384` et **définir un mot de passe** d'administration dès la première connexion
   (Actions → Paramètres → Interface graphique).
3. Noter l'**ID de l'appareil** du serveur (Actions → Afficher mon ID).
4. Ajouter le dossier : chemin `/var/syncthing/inbox/<id>`, ID de dossier `galadriel-<id>`, type **Réception seule**
   (onglet Avancé). Ne rien partager d'autre.

Les fichiers reçus appartiennent à l'utilisateur d'Unraid (`PUID`/`PGID`, 99:100 par défaut), le même que Galadriel : sans
cela, l'ouverture d'un lot ne pourrait pas les déplacer.

## 2. Côté téléphone (Android)

1. Installer **Syncthing-Fork** (F-Droid, ou le Play Store).
2. Ajouter l'appareil serveur (bouton + → Ajouter un appareil, saisie ou lecture du QR code de son ID).
3. Accepter côté serveur la demande de connexion du téléphone (une bannière apparaît dans l'interface) et donner un nom
   clair à l'appareil.
4. Ajouter le dossier de scans du téléphone, ID **`galadriel-<id>`** (le même que sur le serveur), type **Envoi seul**,
   partagé avec le serveur. Accepter le dossier côté serveur s'il le propose, en vérifiant que son chemin reste
   `/var/syncthing/inbox/<id>`.
5. Réglages de Syncthing-Fork : démarrer au lancement de l'appareil, et choisir les conditions d'exécution (Wi-Fi seul,
   ou aussi les données mobiles ; pendant la charge ou non), selon le volume des scans.

**Envoi seul côté téléphone, Réception seule côté serveur, toujours** : l'ouverture d'un lot *déplace* les fichiers hors de
la boîte d'arrivée ; avec un partage dans les deux sens, cette suppression remonterait au téléphone.

## Réseau

Le protocole de Syncthing n'est pas du HTTP : NPM ne peut pas le relayer en HTTPS (seule l'interface 8384 est du HTTP, et
elle ne doit pas être publiée). Deux cas :

- **Sur le Wi-Fi de la maison** : découverte locale ou adresse directe `tcp://<serveur>:22000`, rien à configurer.
- **Hors du Wi-Fi** : aucun port n'est ouvert. Les deux appareils se joignent par la **découverte globale** et les **relais
  publics** de Syncthing, laissés activés sur les deux appareils (Paramètres → Connexions). Le contenu reste chiffré de
  bout en bout ; seules les métadonnées de connexion (identifiant d'appareil, adresses IP) passent par les serveurs
  publics. C'est lent, mais suffisant pour des scans ; une connexion directe est préférée dès qu'elle est possible.
  Alternative sans serveur public : le téléphone sur le VPN, et l'adresse `tcp://<ip VPN du serveur>:22000` de l'appareil.

## Ce qui arrive dans l'atelier

La boîte d'arrivée est reprise à l'ouverture d'un lot ; voir [Ouverture d'un lot](atelier.md#ouverture-dun-lot) pour le
détail. À retenir côté Syncthing :

- Les fichiers en cours de transfert (`.syncthing.*.tmp`) et ceux modifiés depuis moins de 30 s sont **laissés** et repris à
  l'ouverture suivante.
- Un **sous-dossier = un lot**. Les fichiers à la racine forment un lot daté de l'ouverture.
- **HEIC n'est pas pris en charge** : configurer l'application de scan du téléphone pour produire du JPEG, ou du DNG.

## Vérifier et dépanner

| Symptôme | Cause probable |
|---|---|
| Le dossier reste « Non synchronisé » ou « Déconnecté » | Appareil non accepté d'un côté, ID de dossier différent, ou relais désactivés (hors Wi-Fi) |
| Rien dans l'interface de Galadriel | Mauvais chemin de volume (la ligne de l'instance manque dans le compose), ou fichiers encore en transfert |
| Le serveur affiche des « éléments modifiés localement » | Normal en Réception seule : les fichiers déplacés vers l'atelier n'existent plus dans le dossier. Ne **pas** utiliser « Annuler les modifications locales », qui les recopierait dans la boîte d'arrivée |
| Fichiers en double dans l'atelier | Le dossier est resté en Réception/Envoi dans les deux sens, ou « Annuler les modifications locales » a été utilisé |
| Erreur d'écriture dans `inbox` | `PUID`/`PGID` du service `syncthing` différents de ceux du propriétaire de `GALADRIEL_DATA_DIR` |

Test de bout en bout : déposer une photo dans le dossier du téléphone, attendre qu'elle apparaisse dans
`instances/<id>/inbox/`, puis ouvrir le lot dans l'interface de Galadriel (étape Lots).
