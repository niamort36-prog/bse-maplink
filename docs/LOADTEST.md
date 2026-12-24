# Test de charge

Script : `server/src/scripts/loadtest.ts`. Compte orga lu dans `.env`
(`DEV_ORGA_EMAIL`, `DEV_ORGA_PASSWORD`). La partie créée est archivée à la fin.

```bash
npm run loadtest --workspace server -- --players 200 --duration 120
# options : --api http://… --interval 3000
```

Chaque joueur simulé rejoint par QR (vraies invitations), ouvre son socket,
puis marche au hasard (≈ 1,5 m/s) dans un carré de 1,2 km. Il envoie sa
position toutes les 3 s (cadence normale, §7) et un message d'équipe par
minute environ. Une zone à déclencheur couvre le centre : chaque position
passe par l'évaluation PostGIS. Chaque équipe a un drone actif tout le
long, avec une révélation toutes les 5 s.

Mesures :
- **accusé** : délai entre l'envoi d'une position et sa confirmation par le
  serveur (validation, écriture en base, géofences) ;
- **diffusion** : délai entre l'horodatage serveur d'une position et sa
  réception par chaque coéquipier.

## Résultats — 2026-12-11

Poste de dev (Ryzen 5 7600X, Windows 11). API en mode dev (`tsx watch`).
PostGIS 16 en Docker. Client et serveur sur la même machine.

| | |
|---|---|
| Joueurs | 200 (2 équipes de 100) |
| Durée | 120 s |
| Adhésions | 200 en 0,7 s |
| Connexions temps réel | 200/200 en 0,4 s |
| Positions envoyées | 7 981 (66,5/s) |
| Positions reçues par les clients | 798 100 (≈ 6 650/s) |
| Accusé — médiane / p95 / p99 / max | 11 / 23 / 31 / 41 ms |
| Diffusion — médiane / p95 / p99 / max | 6 / 15 / 22 / 36 ms |
| Messages de chat | 298, aucun refus |
| Révélations de drone | 5 000 |
| Erreurs | aucune |
| Processeur de l'API | ≈ 20 % d'un cœur |
| Mémoire de l'API | ≈ 190 Mo, stable |

Le premier passage a trouvé un défaut : 168 messages de chat sur 288 ont été
refusés (429). Les limites de débit comptaient par IP, et tout le test
partage une IP, comme un terrain derrière un même Wi-Fi. Elles comptent
désormais par session (D47).

Limites de ce test : pas de latence réseau réelle, ni de 4G. Le serveur de
production (Freebox) sera bien moins puissant que ce poste : à refaire
dessus avant la première partie réelle.

## Résultats — 2026-12-24 (dimensionnement d'un hébergement)

Même poste, passages de 30 s, API en mode dev. Débit mesuré côté client (trames Socket.IO, sans TLS ni en-têtes TCP).

| | 200 joueurs | 500 joueurs | 5 parties de 200 |
|---|---|---|---|
| Positions reçues | 6 650/s | 41 700/s | ≈ 33 000/s |
| Débit par joueur | 9 ko/s | 22 ko/s | 9 ko/s |
| Débit du serveur | ≈ 14 Mbit/s | ≈ 89 Mbit/s | ≈ 72 Mbit/s |
| Diffusion p95 | 11 ms | 66 ms | ≈ 35 ms |
| Processeur de l'API | ≈ 17 % d'un cœur | ≈ 80 % d'un cœur | ≈ 80 % d'un cœur |
| Mémoire de l'API | 190 Mo | 390 Mo | 480 Mo |

- L'API tient dans **un seul processus** : la limite est la vitesse d'un cœur, pas leur nombre. Le coût suit le carré de la taille des
  équipes (chaque position part à tous les coéquipiers).
- Dans le passage à 5 parties, 405 connexions sur 1 000, ouvertes dans la même seconde, ont d'abord été refusées, puis
  rétablies seules (toutes les positions sont arrivées).
- Stockage : 269 octets par position avec les index, 74 dans la sauvegarde compressée. À une position toutes les 3 s : 0,32 Mo par joueur
  et par heure, soit ≈ 0,5 Go pour 200 joueurs pendant 8 h.
