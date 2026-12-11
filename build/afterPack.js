// Hook afterPack do electron-builder (ESM — o projeto usa "type": "module").
//
// No Linux, o sandbox do Chromium/Electron exige que o binário chrome-sandbox
// esteja com o bit SUID (modo 4755). O electron-builder 26 não seta mais esse
// bit no linux-unpacked, então este hook garante o bit no app desempacotado
// (appOutDir) ANTES de virar .deb/AppImage — no .deb o dono do arquivo sai
// root:root (0/0 via fpm/fakeroot), e build/afterInstall.sh (deb.afterInstall)
// refaz o chmod 4755 no pós-instalação como belt-and-braces.
import fs from 'node:fs';
import path from 'node:path';

export default async (context) => {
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
