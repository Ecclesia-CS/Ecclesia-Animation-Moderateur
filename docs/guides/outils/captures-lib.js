const { chromium } = require('playwright');
const BASE = 'http://localhost:5173/Ecclesia-Animation-Moderateur/';
const OUT = require('path').join(__dirname, '..', 'captures') + '/';
const PWD = process.env.SA_PWD;
async function admin(scale = 2, height = 800) {
  const browser = await chromium.launch({ args: ['--lang=fr-FR'], proxy: { server: process.env.HTTPS_PROXY, bypass: 'localhost,127.0.0.1' } });
  const ctx = await browser.newContext({ viewport: { width: 1280, height }, deviceScaleFactor: scale, locale: 'fr-FR' });
  await ctx.route((process.env.SUPABASE_URL || 'https://mnjqrlrrzrycuconlfqb.supabase.co') + '/**', async route => {
    const req = route.request();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET,HEAD,PUT,PATCH,POST,DELETE,OPTIONS', 'access-control-allow-headers': req.headers()['access-control-request-headers'] || '*', 'access-control-max-age': '3600' } });
    return route.continue();
  });
  const page = await ctx.newPage();
  page.on('requestfailed', r => console.log('REQFAIL', r.url().slice(0,80), r.failure()?.errorText)); page.on('pageerror', e => console.log('PAGEERR', e.message));
  await page.goto(BASE + '#superadmin');
  await page.waitForTimeout(1500);
  const pw = page.locator('input[type=password]');
  if (await pw.count()) { await pw.first().fill(PWD); await pw.first().press('Enter'); await page.waitForTimeout(2500); }
  return { browser, ctx, page };
}
async function shot(page, name, opts = {}) { await page.screenshot({ path: OUT + name, ...opts }); console.log('shot', name); }
module.exports = { admin, shot, BASE, OUT, chromium };
module.exports.openSession = async (page, title = 'Guide · Séance complète') => {
  await page.getByText(title, { exact: true }).first().click(); await page.waitForTimeout(2500);
};
module.exports.tab = async (page, label) => { await page.getByRole('button', { name: label }).first().click(); await page.waitForTimeout(1500); };
module.exports.nextPhase = async (page) => {
  const b = page.getByRole('button', { name: /^Passer en / }).first(); const name = await b.innerText(); await b.click(); await page.waitForTimeout(800);
  await page.getByRole('button', { name: 'Confirmer' }).click(); await page.waitForTimeout(2500); console.log('phase via', name);
};
