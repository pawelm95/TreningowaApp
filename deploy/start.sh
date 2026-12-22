#!/bin/sh
# Start aplikacji na Fly.io Sprite (URL sprite'a kieruje na port 8080)
cd "$(dirname "$0")/.." || exit 1
export PORT=8080 HOST=0.0.0.0 TRUST_PROXY=1 COOKIE_SECURE=1
# Przy PIERWSZYM starcie odkomentuj i wpisz własne mocne hasło admina (potem usuń tę linię i zmień hasło w aplikacji):
# export ADMIN_PASSWORD='TU_WPISZ_HASLO'
exec node server.js
