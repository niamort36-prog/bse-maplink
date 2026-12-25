# Mise en ligne de l'API

Le front est déjà en ligne sur GitHub Pages
(`https://niamort36-prog.github.io/bse-maplink/`). Il lui faut une API
joignable **en HTTPS** depuis les téléphones : un navigateur refuse qu'une
page HTTPS parle à une API en HTTP simple.

Solution retenue pour la phase de test (D53) :

| Brique | Choix | Pourquoi |
|---|---|---|
| Machine | VM Debian de la **Freebox Delta / Ultra** | allumée en permanence, gratuite, pas de PC à laisser tourner |
| Accès public | **Tailscale Funnel** | HTTPS automatique, adresse fixe `https://bse.<tailnet>.ts.net`, aucun port à ouvrir, sans nom de domaine |
| Pile | `docker-compose.prod.yml` | API + PostGIS + sauvegarde quotidienne, identique sur un futur serveur |

Passer plus tard sur un vrai serveur : même `install.sh`, puis soit garder
Funnel, soit un domaine (Cloudflare Tunnel ou Caddy). Seule l'adresse de
l'API change (variable `API_URL` + « Adresse du serveur » dans les Réglages des appareils déjà installés).

## 1. Créer la VM sur la Freebox

Dans Freebox OS (`mafreebox.freebox.fr`) › **VMs** › nouvelle VM :

- système **Debian** (le plus récent proposé), processeur ARM64 ;
- **2 vCPU** et le plus de mémoire proposée (2 Go idéalement, 1 Go suffit
  pour une centaine de joueurs) ;
- disque **32 Go** (base + sauvegardes) ;
- utilisateur et **clé SSH** (ou mot de passe) dans les réglages
  cloud-init ;
- démarrage automatique de la VM activé.

Noter l'adresse IP locale de la VM (Freebox OS › Périphériques réseau), puis
s'y connecter depuis le PC :

```powershell
ssh <utilisateur>@<ip-de-la-vm>
```

## 2. Préparer Tailscale (une fois)

1. Créer un compte gratuit sur tailscale.com.
2. Console d'administration › **DNS** : activer *MagicDNS* et *HTTPS
   Certificates*.
3. Console › **Settings › Keys** › *Generate auth key* : clé à usage unique,
   non éphémère. La copier (`tskey-auth-…`).
4. Funnel doit être autorisé dans **Access controls**. Les comptes récents
   l'ont par défaut ; sinon, ajouter :

   ```json
   "nodeAttrs": [{ "target": ["autogroup:member"], "attr": ["funnel"] }]
   ```

## 3. Installer l'API sur la VM

```sh
curl -fsSL https://raw.githubusercontent.com/niamort36-prog/bse-maplink/main/deploy/install.sh -o install.sh
sudo sh install.sh
```

Le script installe Docker et Git, récupère le code dans `/opt/bse-maplink`,
demande l'e-mail du super-admin et la clé Tailscale, **génère les secrets**,
construit et démarre tout. Le premier lancement prend plusieurs minutes. Il
affiche à la fin l'adresse publique, du type `https://bse.tail1234.ts.net`.

> Garder une copie de `/opt/bse-maplink/.env` hors de la VM : sans
> `INVITE_SECRET`, les QR déjà imprimés ne marchent plus, et sans
> `POSTGRES_PASSWORD` les sauvegardes ne se restaurent pas.

Vérification depuis n'importe quel appareil :
`https://bse.<tailnet>.ts.net/api/v1/health` doit répondre `"status":"ok"`.

## 4. Brancher le front

1. GitHub › dépôt › Settings › Secrets and variables › Actions ›
   **Variables** : `API_URL` = l'adresse publique (sans `/` final).
2. Relancer la CI (onglet Actions › CI › *Run workflow*) : le front est
   reconstruit avec cette adresse.
3. Un appareil qui avait déjà saisi une autre adresse : Réglages › Adresse du
   serveur, saisir la même adresse (ou vider le champ pour reprendre celle par
   défaut).
4. S'inscrire dans la console avec l'e-mail du super-admin.

## Exploitation

Toutes les commandes se lancent dans `/opt/bse-maplink` :

| Besoin | Commande |
|---|---|
| Mettre à jour | `sudo sh deploy/install.sh` (git pull + reconstruction ; migrations au démarrage) |
| État | `sudo docker compose -f docker-compose.prod.yml --profile funnel ps` |
| Journaux de l'API | `sudo docker compose -f docker-compose.prod.yml logs -f --tail 100 api` |
| Redémarrer | `sudo docker compose -f docker-compose.prod.yml --profile funnel restart` |
| Sauvegardes | `./backups/bse-AAAA-MM-JJ.sql.gz`, une par jour, 14 jours gardés |
| Restaurer | `gunzip -c backups/bse-….sql.gz \| sudo docker compose -f docker-compose.prod.yml exec -T db psql -U bse bse` (sur une base vide) |

Copier régulièrement `backups/` hors de la Freebox (un disque qui lâche
emporte la VM et ses sauvegardes) : par exemple
`scp -r <utilisateur>@<ip>:/opt/bse-maplink/backups .` depuis le PC.

## Mot de passe oublié : envoi des e-mails (D141)

L'API envoie les liens par un compte e-mail existant (SMTP). Sans réglage, tout
marche sauf « Mot de passe oublié ? », qui le dit.

1. Prendre l'adresse SMTP de la boîte d'envoi. Avec Gmail : activer la validation
   en deux étapes, puis créer un « mot de passe d'application »
   (https://myaccount.google.com/apppasswords) ; ne jamais utiliser le mot de passe
   du compte. Une boîte réservée à cet usage est préférable : les orgas voient
   son adresse.
2. Sur la VM, dans `/opt/bse-maplink/.env` :

   ```sh
   SMTP_URL=smtps://adresse%40gmail.com:motdepasseapplication@smtp.gmail.com:465
   MAIL_FROM=BSE MapLink <adresse@gmail.com>
   ```

   Dans `SMTP_URL`, le `@` de l'adresse s'écrit `%40`, et le mot de passe sans espaces.
3. Relancer `sudo sh deploy/install.sh`, puis essayer depuis la console.

Le lien ouvre le site public ; pour une autre adresse, régler aussi `SITE_URL`.

## Notifications app fermée (D144)

Le **site** n'a besoin d'aucun réglage. Les apps demandent une clé chacune. Ces
clés restent sur la VM : jamais dans le dépôt, un message ou une conversation.

**Android (Firebase, gratuit)**

1. https://console.firebase.google.com → créer un projet « BSE MapLink », sans
   Google Analytics. Un projet à part : sa clé ne doit pas ouvrir la base de
   BSE Médical.
2. *Ajouter une application* → Android, nom du package `fr.bravosierraevents.maplink`.
   Télécharger `google-services.json` et le mettre dans `web/android/app/` du dépôt
   (il n'est pas secret : il est lisible dans toute app publiée).
3. ⚙ *Paramètres du projet › Comptes de service › Générer une nouvelle clé privée*.
   Ce second fichier **est secret**.

**iPhone (Apple)**

1. developer.apple.com → Certificates, Identifiers & Profiles → *Identifiers* →
   `fr.bravosierraevents.maplink` → cocher **Push Notifications** → *Save*.
2. *Keys* → **+** → nom « MapLink notifications », cocher **Apple Push Notifications
   service (APNs)** (environnement *Sandbox & Production* ou *Production*) → télécharger
   le fichier `.p8` (**une seule fois possible**) et noter le **Key ID**.

**Sur la VM**

Les fichiers se recopient sur une seule ligne. Sous Windows, dans PowerShell, cette
commande met la ligne dans le presse-papiers (adapter le chemin du fichier) :

```powershell
[Convert]::ToBase64String([IO.File]::ReadAllBytes("$HOME\Downloads\fichier.json")) | Set-Clipboard
```

Dans `/opt/bse-maplink/.env` :

```sh
FCM_SERVICE_ACCOUNT=<la clé Firebase, sur une ligne>
APNS_KEY=<le fichier .p8, sur une ligne>
APNS_KEY_ID=<Key ID>
APNS_TEAM_ID=<Team ID>
```

Puis `sudo sh deploy/install.sh`. Une clé mal recopiée coupe seulement son chemin :
`docker compose -f docker-compose.prod.yml logs api | grep notif` le dit.

## Drones (D65)

Le service `mediamtx` et les ports du tunnel sont installés par
`sudo sh deploy/install.sh`, rien à faire de plus pour la **vidéo** :

- port public **10000** : la vidéo RTMP des drones (`rtmp://bse.<tailnet>.ts.net:10000/live/<clé>`,
  lien donné par l'app dans Drones › Réglages › Vidéo) ;
- port public **8443** : la position des radiocommandes DJI Pilot 2 (MQTT chiffré).

Ces deux ports sont ouverts par Tailscale Funnel (seuls 443, 8443 et 10000 le
peuvent). Rien ne s'ouvre sur la box.

La **position** par DJI Pilot 2 (gamme Enterprise) demande une licence DJI,
gratuite :

1. Créer un compte sur https://developer.dji.com, puis *Apps › Create App*,
   type **Cloud API**.
2. Valider l'adresse e-mail reçue, puis ouvrir l'application créée : elle
   affiche **App ID**, **App Key** et **App License**.
3. Sur la VM, dans `/opt/bse-maplink/.env`, renseigner `DJI_APP_ID`,
   `DJI_APP_KEY` et `DJI_APP_LICENSE`, puis relancer `sudo sh deploy/install.sh`.

Sans licence, la vidéo fonctionne ; l'onglet Position l'indique simplement.

La vidéo passe par le tunnel puis par l'API : compter environ 2 Mbit/s
montants par spectateur et par drone (720p). Sur une fibre, une dizaine de
spectateurs ne pose pas de problème.

## Limites de la phase de test

- **Latence** : Funnel passe par les relais de Tailscale, ce qui ajoute
  quelques dizaines de millisecondes ; sans gêne pour des positions envoyées
  toutes les quelques secondes.
- **Disponibilité** : une coupure de la box ou une mise à jour Freebox coupe
  l'API ; les téléphones gardent la carte et rejouent leurs envois au retour
  (§7).
- **Processeur** : la VM est plus lente qu'un PC ; le test de charge reste à
  refaire sur la Freebox avant une grosse partie :
  `npm run loadtest --workspace server -- --api https://bse.<tailnet>.ts.net --players 100`
  depuis le PC (avec un compte orga de test créé sur ce serveur, voir
  docs/LOADTEST.md). Archiver ensuite les parties de test.
