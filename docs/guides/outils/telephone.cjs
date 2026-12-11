// Captures en vue téléphone (guide participant). Usage :
//   node telephone.cjs <fichier-etat.json> <script.js>
// Le script exporte async (page, { shot, ctx }) => {...}. L'état du navigateur
// (identité anonyme Supabase, localStorage) est relu puis réenregistré dans
// <fichier-etat.json>, pour garder le même « participant » d'un script à l'autre.
const fs = require('fs'), path = require('path');
const { chromium, devices } = require('playwright');
const BASE = 'http://localhost:5173/Ecclesia-Animation-Moderateur/';
const OUT = path.join(__dirname, '..', 'captures') + '/';
async function telephone(stateFile) {
  const browser = await chromium.launch({ args: ['--lang=fr-FR'], proxy: { server: process.env.HTTPS_PROXY, bypass: 'localhost,127.0.0.1' } });
  const ctx = await browser.newContext({ ...devices['iPhone 13'], locale: 'fr-FR', storageState: fs.existsSync(stateFile) ? stateFile : undefined });
  // Le proxy des sessions cloud répond 502 aux pré-requêtes CORS : on les sert ici.
  await ctx.route((process.env.SUPABASE_URL || 'https://mnjqrlrrzrycuconlfqb.supabase.co') + '/**', async route => {
    const req = route.request();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET,HEAD,PUT,PATCH,POST,DELETE,OPTIONS', 'access-control-allow-headers': req.headers()['access-control-request-headers'] || '*', 'access-control-max-age': '3600' } });
    return route.continue();
  });
  const page = await ctx.newPage();
  page.on('pageerror', e => console.log('PAGEERR', e.message));
  return { browser, ctx, page };
}
// Capture brute (PNG) dans le dossier de travail ; recadrage/JPEG ensuite.
async function shot(page, name, opts = {}) { const p = (process.env.RAW || OUT) + name + '.png'; await page.screenshot({ path: p, ...opts }); console.log('shot', p); }
module.exports = { telephone, shot, BASE, OUT };
if (require.main === module) (async () => {
  const [stateFile, script] = process.argv.slice(2);
  const { browser, ctx, page } = await telephone(stateFile);
  try { await require(path.resolve(script))(page, { shot: (n, o) => shot(page, n, o), ctx, BASE }); }
  catch (e) { console.log('ERREUR', e.message.split('\n').slice(0,3).join(' | ')); await page.screenshot({ path: (process.env.RAW || OUT) + '_erreur.png' }); }
  await ctx.storageState({ path: stateFile }); await browser.close();
})();
