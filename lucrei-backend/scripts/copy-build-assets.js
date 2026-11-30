// O `tsc` só emite .js - arquivos que o código lê do disco em runtime via
// __dirname (como os certificados raiz da Apple usados pra verificar compras
// in-app, ver src/lib/apple-iap.ts) precisam ser copiados pra dist/ à mão.
// Sem isso, em produção (node dist/index.js) toda verificação de compra da
// Apple falha com ENOENT e o app mostra erro ao assinar.
const fs = require('node:fs');
const path = require('node:path');

const ASSET_DIRS = ['lib/apple-certs'];

for (const dir of ASSET_DIRS) {
  const from = path.join(__dirname, '..', 'src', dir);
  const to = path.join(__dirname, '..', 'dist', dir);
  fs.cpSync(from, to, { recursive: true });
  console.log(`copiado: src/${dir} -> dist/${dir}`);
}
