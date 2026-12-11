#!/bin/sh
# Installation de l'API BSE MapLink sur une machine Debian / Ubuntu
# (VM de Freebox Delta / Ultra, ou serveur). À lancer avec sudo :
#   curl -fsSL https://raw.githubusercontent.com/niamort36-prog/bse-maplink/main/deploy/install.sh -o install.sh
#   sudo sh install.sh
# Relancer le script met à jour l'installation (git pull + reconstruction).
set -eu

DIR=/opt/bse-maplink
REPO=https://github.com/niamort36-prog/bse-maplink.git

if [ "$(id -u)" -ne 0 ]; then echo "À lancer avec sudo." >&2; exit 1; fi

echo "== Paquets de base"
apt-get update -qq
apt-get install -y -qq git ca-certificates curl openssl >/dev/null

if ! command -v docker >/dev/null 2>&1; then
  echo "== Installation de Docker (script officiel get.docker.com)"
  curl -fsSL https://get.docker.com | sh
fi
systemctl enable --now docker >/dev/null

echo "== Code"
if [ -d "$DIR/.git" ]; then
  git -C "$DIR" pull --ff-only
else
  git clone "$REPO" "$DIR"
fi
cd "$DIR"

if [ ! -f .env ]; then
  echo "== Configuration (.env)"
  cp .env.prod.example .env
  printf "Adresse e-mail du super-admin : "
  read -r email
  printf "Clé Tailscale (tskey-auth-…, vide pour plus tard) : "
  read -r tskey
  sed -i "s|^POSTGRES_PASSWORD=.*|POSTGRES_PASSWORD=$(openssl rand -hex 24)|" .env
  sed -i "s|^INVITE_SECRET=.*|INVITE_SECRET=$(openssl rand -hex 32)|" .env
  sed -i "s|^SUPERADMIN_EMAIL=.*|SUPERADMIN_EMAIL=$email|" .env
  sed -i "s|^TS_AUTHKEY=.*|TS_AUTHKEY=$tskey|" .env
  chmod 600 .env
  echo "   .env créé (secrets générés). Gardez-en une copie : sans INVITE_SECRET, les QR imprimés ne marchent plus."
fi

PROFILE=""
if grep -q '^TS_AUTHKEY=tskey' .env; then PROFILE="--profile funnel"; fi

echo "== Construction et démarrage (premier lancement : plusieurs minutes)"
# shellcheck disable=SC2086
docker compose -f docker-compose.prod.yml $PROFILE up -d --build --remove-orphans

echo "== Attente de l'API"
i=0
until curl -fsS http://127.0.0.1:3000/api/v1/health >/dev/null 2>&1; do
  i=$((i + 1)); [ $i -gt 60 ] && { echo "L'API ne répond pas : docker compose -f docker-compose.prod.yml logs api" >&2; exit 1; }
  sleep 2
done
echo "   API en ligne sur la machine."

if [ -n "$PROFILE" ]; then
  sleep 5
  name=$(docker compose -f docker-compose.prod.yml exec -T tailscale tailscale status --json 2>/dev/null | sed -n 's/.*"DNSName": *"\([^"]*\)\.".*/\1/p' | head -1)
  echo "   Adresse publique : https://${name:-<nom>.<tailnet>.ts.net}"
  echo "   À saisir dans GitHub (variable API_URL) et dans Réglages › Serveur de l'app."
else
  echo "   Pas de clé Tailscale : ajoutez TS_AUTHKEY dans $DIR/.env puis relancez ce script."
fi
