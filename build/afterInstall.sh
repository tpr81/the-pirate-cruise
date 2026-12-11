#!/bin/sh
# Pós-instalação do .deb (the-pirate-cruise), llamado por electron-builder via deb.afterInstall.
#
# O sandbox do Chromium/Electron exige que o binário chrome-sandbox esteja com
# SUID root (modo 4755, dono root:root). Em instalações por .deb isso normalmente já
# vem no pacote, mas garantimos aqui por belt-and-braces: se o bit SUID se perdeu
# (sistema de arquivos montado com nosuid, extração manual, atualização que não
# preservou permissões), o app quebra na inicialização em distros Debian/Ubuntu
# modernas — este script restaura 4755 root:root a cada instalação/atualização.
#
# ATENÇÃO: o electron-builder 26 trata este arquivo como template e expande
# sequências no formato cifrão + abre-chaves + nome + fecha-chaves. Qualquer
# dessas sequências que não seja macro conhecida (executable,
# sanitizedProductName, productFilename) faz o build falhar com
# "Macro ... is not defined". Por isso neste script só usamos $variavel
# simples, sem chaves.
set -e

APP_DIR="/opt/The Pirate Cruise"
if [ ! -d "$APP_DIR" ]; then
  # fallback: diretório em /opt que contenha o app Electron empacotado
  for d in /opt/*/; do
    if [ -e "$d/chrome-sandbox" ] && [ -d "$d/resources" ]; then
      APP_DIR="$d"  # mantém a barra final; caminhos com barra dupla são equivalentes
      break
    fi
  done
fi

if [ -e "$APP_DIR/chrome-sandbox" ]; then
  chown root:root "$APP_DIR/chrome-sandbox" 2>/dev/null || true
  chmod 4755 "$APP_DIR/chrome-sandbox" 2>/dev/null || true
  echo "[the-pirate-cruise] chrome-sandbox: $(stat -c '%a %U:%G' "$APP_DIR/chrome-sandbox" 2>/dev/null || echo 'permissões não aplicadas (ok se FS for nosuid)')"
fi

exit 0
