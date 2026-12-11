// Hook afterPack do electron-builder (carregado automaticamente de build/afterPack.js).
//
// No Linux, o sandbox do Chromium/Electron exige que o chrome-sandbox esteja com o
// bit SUID (modo 4755). Este hook garante o bit no app desempacotado (appOutDir)
// antes de virar .deb/AppImage — o dono do arquivo no pacote .deb sai root:root, e o
// build/afterInstall.sh (deb.afterInstall) reforça no pós-instalação.
const fs = require('node:fs');
const path = require('node:path');

exports.default = async (context) => {
  if (context.electronPlatformName !== 'linux') return;
  const sandboxBin = path.join(context.appOutDir, 'chrome-sandbox');
  try {
    fs.chmodSync(sandboxBin, 0o4755);
    console.log(`[afterPack] chrome-sandbox chmod 4755 em ${sandboxBin}`);
  } catch (err) {
    // não falha o build: o afterInstall.sh do .deb ainda garante no pós-instalação
    console.warn(`[afterPack] aviso: não foi possível dar chmod 4755 em ${sandboxBin}: ${err.message}`);
  }
};
