// Tests Ricette against Everyday's real server, in real browsers, with a stand-in for GitHub's API (v62).
//   EVERYDAY=/path/to/everyday-app node tools/test/server-sync.mjs [move|random|all] [seconds]
// Needs Playwright with Chromium. Uses only made-up data and temporary folders; or DATA=/path/to/a/copy/of/ricette-data.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const { chromium } = createRequire(import.meta.url)('playwright');
const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const { makeServer } = await import(join(process.env.EVERYDAY || join(ROOT, '../everyday-app'), 'server/server.mjs'));
const what = process.argv[2] || 'all'; const SECONDS = Number(process.argv[3]) || 20;
const sleep = (ms) => new Promise((ok) => { setTimeout(ok, ms); });
const b64 = (x) => Buffer.from(x).toString('base64');

// ---------- the app's files ----------
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.webmanifest': 'application/manifest+json', '.png': 'image/png' };
const site = createServer((req, res) => {
  const f = join(ROOT, decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/$/, '/index.html'));
  if (!f.startsWith(ROOT) || !existsSync(f) || !statSync(f).isFile()) { res.writeHead(404).end(); return; }
  res.writeHead(200, { 'Content-Type': TYPES[extname(f)] || 'application/octet-stream', 'Cache-Control': 'no-store' }).end(readFileSync(f));
});
await new Promise((ok) => { site.listen(0, '127.0.0.1', ok); });
const APP = `http://localhost:${site.address().port}/`;

// ---------- GitHub's API, as much of it as the app uses ----------
function fakeGithub(files) { // path → Buffer
  const sha = (b) => createHash('sha1').update(b).digest('hex');
  const g = { files, writes: 0, failBlobsAfter: Infinity, blobReads: 0 };
  g.handle = async (route) => {
    const req = route.request(); const url = new URL(req.url());
    const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': '*' };
    const json = (status, body) => route.fulfill({ status, headers, contentType: 'application/json', body: JSON.stringify(body) });
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    const path = decodeURIComponent(url.pathname.replace(/^\/repos\/[^/]+\/[^/]+\/?/, ''));
    if (!path) return json(200, { private: true, permissions: { push: true } });
    if (path.startsWith('git/trees/')) return json(200, { truncated: false, tree: [...files].map(([p, b]) => ({ path: p, type: 'blob', size: b.length, sha: sha(b) })) });
    const p = path.replace(/^contents\//, '');
    if (req.method() === 'PUT') {
      const b = JSON.parse(req.postData()); const old = files.get(p);
      if (old && b.sha !== sha(old)) return json(b.sha ? 409 : 422, {});
      files.set(p, Buffer.from(b.content, 'base64')); g.writes++;
      return json(200, { content: { sha: sha(files.get(p)) } });
    }
    const f = files.get(p);
    if (!f) {
      const inside = [...files].filter(([x]) => x.startsWith(`${p}/`) && !x.slice(p.length + 1).includes('/'));
      return inside.length ? json(200, inside.map(([x, b]) => ({ type: 'file', path: x, sha: sha(b), size: b.length }))) : json(404, {});
    }
    if (/raw/.test(req.headers().accept || '')) {
      if (++g.blobReads > g.failBlobsAfter) return route.abort();
      return route.fulfill({ status: 200, headers, contentType: 'application/octet-stream', body: f });
    }
    return json(200, { sha: sha(f), size: f.length, content: f.length < 1_000_000 ? b64(f) : '' });
  };
  return g;
}
const list = (rows) => Buffer.from(JSON.stringify(rows, null, 1));
function sampleRepo() {
  if (process.env.DATA) {
    const files = new Map();
    for (const top of ['data', 'images', 'push', 'books']) {
      if (!existsSync(join(process.env.DATA, top))) continue;
      for (const e of readdirSync(join(process.env.DATA, top), { recursive: true, withFileTypes: true })) if (e.isFile()) { const f = join(e.parentPath, e.name); files.set(relative(process.env.DATA, f), readFileSync(f)); }
    }
    return files;
  }
  const img = (n) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(400 + n, n)]);
  const files = new Map(Array.from({ length: 30 }, (_, i) => [`images/r_${i}.jpg`, img(i)]));
  files.set('images/steps/r_1-1-1.jpg', img(99));
  files.set('books/.progress/x.json', Buffer.from('{}'));
  files.set('push/vapid.json', Buffer.from(JSON.stringify({ publicKey: 'PUB', privateKey: 'PRIV' })));
  files.set('data/recipes.json', list(Array.from({ length: 30 }, (_, i) => ({ id: `r_${i}`, title: `Ricetta ${i}`, ingredients: [], steps: ['Uno', 'Due'], stepPhotos: [[], []], photos: [`images/r_${i}.jpg`], stage: 'fav', photoTried: 1, updatedAt: 1000 + i }))));
  files.set('data/pantry.json', list([{ id: 'p1', name: 'Farina', qty: 1, unit: 'kg', updatedAt: 1000 }, { id: 'gone', deleted: true, updatedAt: Date.now() - 1e6 }]));
  files.set('data/shopping.json', list([{ id: 'milk', name: 'Latte', updatedAt: 1000 }]));
  files.set('data/prefs.json', list([{ id: 'contract', value: 1, updatedAt: 1000 }, { id: 'stagesV1', value: 1, updatedAt: 1000 }, { id: 'catCleanV1', value: 1, updatedAt: 1 }, { id: 'refoodV58_3', value: 1, updatedAt: 1 }]));
  return files;
}

// ---------- devices ----------
const browser = await chromium.launch();
async function device(github, { native = false, lang = 'it' } = {}) {
  const ctx = await browser.newContext({ serviceWorkers: 'block', locale: lang });
  const d = { ctx, drop: 0, cut: false, native: null };
  await ctx.route(/^https:\/\//, (r) => (r.request().url().startsWith('https://api.github.com/repos/t/') ? (d.cut ? r.abort() : github.handle(r)) : r.abort()));
  if (native) {
    await ctx.exposeFunction('sharedPublish', (x) => { d.native.mine = x; });
    await ctx.exposeFunction('sharedRead', () => d.native.theirs);
    d.native = { mine: null, theirs: {} };
    await ctx.addInitScript(() => { window.Capacitor = { isNativePlatform: () => true, Plugins: { Shared: { publish: (x) => window.sharedPublish(x), read: (x) => window.sharedRead(x) } } }; });
  }
  d.open = async () => {
    const page = await ctx.newPage();
    page.on('pageerror', (e) => { if (/setupUpdates/.test(e.stack)) return; // no service worker here
      console.log('PAGE ERROR', e.stack); process.exitCode = 1; });
    await page.goto(APP); await page.waitForSelector('#view > *');
    return page;
  };
  d.page = await d.open();
  return d;
}
const S = (page, fn, arg) => page.evaluate(`(async () => { const store = await import('/js/store.js'); const sync = await import('/js/sync.js'); return (${fn})(store, sync, ${JSON.stringify(arg ?? null)}); })()`);
const until = async (fn, msg, ms = 20_000) => { const end = Date.now() + ms; for (;;) { if (await fn()) return; if (Date.now() > end) throw new Error(`Timeout: ${msg}`); await sleep(100); } };
const connectGithub = async (page) => { await S(page, (s) => s.saveSettings({ owner: 't', repo: 'data', token: 'x', verified: true })); const r = await S(page, (s, y) => y.syncNow()); assert.ok(r.ok, JSON.stringify(r)); };
async function connectSrv(page, url, key) {
  await page.evaluate(() => { location.hash = '#/settings/sync'; });
  await page.waitForSelector('#srv-form');
  await page.fill('#srv-form [name=url]', url); await page.fill('#srv-form [name=key]', key);
  await page.waitForSelector('#srv-form .btn.primary:not([disabled])');
  await page.evaluate(() => document.querySelector('[role=status].conn')?.remove());
  await page.click('#srv-form .btn.primary');
}
const message = (page) => page.$eval('[role=status].conn', (e) => `${e.classList.contains('bad') ? 'BAD ' : ''}${e.textContent}`).catch(() => '');
const settled = (page) => until(() => S(page, (s) => s.serverOn() && !s.pendingCount() && Boolean(s.state.meta.lastSync)), 'sent');
const all = (page) => S(page, (s) => Object.fromEntries(s.COLLECTIONS.map((c) => [c, [...s.state[c]].sort((a, b) => (a.id < b.id ? -1 : 1))])));

const dir = mkdtempSync(join(tmpdir(), 'ricette-'));
let app; let port = 0;
async function startServer() {
  app = makeServer({ dir });
  await new Promise((ok) => { app.server.listen(port, '127.0.0.1', ok); });
  port = app.server.address().port;
}
await startServer();
const URL_ = `http://127.0.0.1:${port}`;
let fails = 0;
async function test(name, fn) { const t0 = Date.now(); try { await Promise.race([fn(), sleep(Number(process.env.TEST_MS) || 300_000).then(() => { throw new Error('took too long'); })]); console.log(`ok    ${name} (${Date.now() - t0} ms)`); } catch (e) { fails++; console.log(`FAIL  ${name}\n${e.stack}`); } }

// ---------- the move and everything around it ----------
if (what !== 'random') {
  const key = app.users.add('ricette'); const mine = app.users.add('me');
  const files = sampleRepo(); const gh = fakeGithub(files);
  const count = JSON.parse(files.get('data/recipes.json')).length;
  const blobs = [...files.keys()].filter((p) => /^images\//.test(p)).length;
  const a = await device(gh); const b = await device(gh);
  await connectGithub(a.page); await connectGithub(b.page);
  await sleep(2500); // the app's own tidying after a first sync, and its sync
  await S(a.page, (s, y) => y.syncNow()); await S(b.page, (s, y) => y.syncNow());

  await test('wrong address, wrong key, another app\'s key', async () => {
    await connectSrv(a.page, 'http://127.0.0.1:9', key); await until(async () => /BAD .*non risponde/.test(await message(a.page)), 'reach');
    await connectSrv(a.page, URL_, 'nope'); await until(async () => /BAD .*non conosce/.test(await message(a.page)), 'key');
    app.dbOf('me').sync({ cursor: 0, ops: [{ op: 'x', c: 'tasks', id: 't', after: { id: 't', updatedAt: 1 } }] });
    await connectSrv(a.page, URL_, mine); await until(async () => /BAD .*altra app/.test(await message(a.page)), 'other');
    assert.equal(await S(a.page, (s) => s.serverOn()), false);
  });
  await test('a broken file on GitHub stops the move, and nothing changes', async () => {
    const good = files.get('data/folders.json'); files.set('data/folders.json', Buffer.from('{oops'));
    await connectSrv(a.page, URL_, key); await until(async () => /BAD .*si è fermato/.test(await message(a.page)), 'stopped');
    assert.equal(await S(a.page, (s) => s.serverOn()), false); assert.equal(app.dbOf('ricette').rev(), 0);
    assert.equal(files.get('data/folders.json').toString(), '{oops');
    if (good) files.set('data/folders.json', good); else files.delete('data/folders.json');
  });
  await test('the line drops while the photos are copied: a second try goes on from there', async () => {
    await S(a.page, async (s) => { for (const k of await s.kvKeys('img:')) await s.kvDel(k); });
    gh.blobReads = 0; gh.failBlobsAfter = Math.floor(blobs / 2);
    await connectSrv(a.page, URL_, key); await until(async () => /BAD .*si è fermato/.test(await message(a.page)), 'stopped', 120_000);
    const half = app.blobsOf('ricette').list('').length; assert.ok(half > 0 && half < blobs, `${half} of ${blobs}`);
    assert.equal(await S(a.page, (s) => s.serverOn()), false);
    gh.failBlobsAfter = Infinity;
  });
  const edits = { a: 'a mano', b: 'farina integrale' };
  await test('the first device moves: every record and photo is there, the repository is untouched', async () => {
    await connectSrv(a.page, URL_, key); await until(async () => /sul tuo server/.test(await message(a.page)), 'done', 240_000);
    assert.equal(app.blobsOf('ricette').list('').length, blobs);
    for (const [p, f] of files) if (/^images\//.test(p)) assert.equal(app.blobsOf('ricette').get(p).size, f.length);
    assert.equal(app.dbOf('ricette').ids().recipes.length, count);
    if (files.has('push/vapid.json')) assert.equal(app.dbOf('ricette').readFile('data/vapid.json').text, files.get('push/vapid.json').toString());
    const g = gh.writes; await S(a.page, (s, y) => { s.upsert('shopping', { id: 'after', name: 'Pane' }); return y.syncNow(); }); await settled(a.page);
    assert.equal(gh.writes, g);
  });
  await test('the second device moves, with edits on both in between: all stay', async () => {
    const id = await S(a.page, (s, y, v) => { const r = s.live('recipes')[0]; s.upsert('recipes', { ...r, notes: v }); return y.syncNow().then(() => r.id); }, edits.a);
    await S(b.page, (s, y, v) => { s.upsert('recipes', { ...s.get('recipes', v.id), title: v.t }); return y.syncNow(); }, { id, t: edits.b });
    await connectSrv(b.page, URL_, key); await until(async () => /sul tuo server/.test(await message(b.page)), 'done', 60_000);
    const r = JSON.parse(app.dbOf('ricette').history('recipes', id).at(-1).data);
    assert.deepEqual([r.title, r.notes], [edits.b, edits.a]);
    assert.ok(await S(b.page, (s) => Boolean(s.get('shopping', 'after'))));
  });
  await test('an edit shows on the other device by itself, within two seconds', async () => {
    await S(a.page, (s, y) => { s.upsert('shopping', { id: 'live1', name: 'Uova' }); return y.syncNow(); });
    await until(() => S(b.page, (s) => Boolean(s.get('shopping', 'live1'))), 'live', 2500);
  });
  await test('offline: edited, closed, reopened, still there and waiting; then different fields of one record both stay', async () => {
    await a.ctx.setOffline(true); await b.ctx.setOffline(true);
    await S(a.page, (s) => { s.upsert('shops', { id: 'sh', name: 'Mercato' }); s.upsert('pantry', { ...s.live('pantry')[0], note: 'A' }); });
    await S(b.page, (s) => { s.upsert('pantry', { ...s.live('pantry')[0], expires: '2030-01-01' }); });
    await sleep(600);
    await a.ctx.setOffline(false); a.cut = true;
    await a.ctx.route(/127\.0\.0\.1/, (r) => r.abort()); // the server can't be reached, the page can
    await a.page.close(); a.page = await a.open();
    assert.ok(await S(a.page, (s) => s.pendingCount() >= 2 && Boolean(s.get('shops', 'sh'))));
    await a.ctx.unroute(/127\.0\.0\.1/); await b.ctx.setOffline(false);
    await S(a.page, (s, y) => y.syncNow()); await S(b.page, (s, y) => y.syncNow()); await S(a.page, (s, y) => y.syncNow());
    const [x, y] = await Promise.all([a.page, b.page].map((p) => S(p, (s) => { const r = s.live('pantry')[0]; return [r.note, r.expires]; })));
    assert.deepEqual(x, ['A', '2030-01-01']); assert.deepEqual(y, x);
  });
  await test('a photo added offline reaches the server before the recipe, and the other device', async () => {
    await a.ctx.route(/127\.0\.0\.1/, (r) => r.abort());
    const path = await S(a.page, async (s) => {
      const photos = await import('/js/photos.js'); const c = document.createElement('canvas'); c.width = c.height = 20; c.getContext('2d').fillRect(0, 0, 9, 9);
      const p = await photos.addPhoto('r_new', await new Promise((ok) => { c.toBlob(ok, 'image/png'); }));
      s.upsert('recipes', { id: 'r_new', title: 'Nuova', ingredients: [], steps: [], photos: [p], stage: 'fav' }); return p;
    });
    await sleep(600); await a.ctx.unroute(/127\.0\.0\.1/);
    await S(a.page, (s, y) => y.syncNow()); await settled(a.page);
    assert.ok(app.blobsOf('ricette').get(path));
    await until(() => S(b.page, (s) => Boolean(s.get('recipes', 'r_new'))), 'recipe');
    assert.ok(await S(b.page, (s, y, p) => y.fetchPhotoBlob(p).then((x) => x?.size > 0), path));
  });
  await test('a new, empty device gets everything, and adds nothing of its own', async () => {
    const was = app.dbOf('ricette').rev();
    const c = await device(gh); await connectSrv(c.page, URL_, key); await until(async () => /sul tuo server/.test(await message(c.page)), 'done');
    await sleep(1500); await settled(c.page);
    assert.deepEqual(await all(c.page), await all(a.page));
    assert.equal(app.dbOf('ricette').rev(), was);
    await test('emptying a device deletes nothing on the server', async () => {
      await c.page.click('[data-action=wipe-local]'); await c.page.click('#confirm[open] [data-confirm=ok]');
      await until(() => S(c.page, (s) => s.live('recipes').length > 0), 'back'); await settled(c.page);
      assert.deepEqual(await all(c.page), await all(a.page)); assert.equal(app.dbOf('ricette').rev(), was);
    });
    await c.ctx.close();
  });
  await test('the server goes back to an older copy: the devices send what it lacks', async () => {
    app.backups('2000-01-01');
    await S(a.page, (s, y) => { s.upsert('shopping', { id: 'later', name: 'Sale' }); return y.syncNow(); });
    app.close(); for (const x of ['', '-wal', '-shm']) rmSync(join(dir, `ricette.db${x}`), { force: true });
    const { copyFileSync } = await import('node:fs'); copyFileSync(join(dir, 'backups/ricette.2000-01-01.db'), join(dir, 'ricette.db'));
    await startServer();
    await S(a.page, (s, y) => y.syncNow()); await settled(a.page);
    assert.ok(app.dbOf('ricette').ids().shopping.includes('later'));
  });
  await test('on the phone: what waits here is open to Everyday, and the other way round, and counts once', async () => {
    const p = await device(gh, { native: true });
    await connectSrv(p.page, URL_, key); await until(async () => /sul tuo server/.test(await message(p.page)), 'done');
    await p.ctx.route(/127\.0\.0\.1/, (r) => r.abort());
    await S(p.page, (s) => { s.upsert('shopping', { id: 'phone', name: 'Burro' }); });
    await until(() => JSON.parse(p.native.mine?.data || '{}').data?.ricette?.edits.some((e) => e.id === 'phone'), 'published');
    const file = JSON.parse(p.native.mine.data).data.ricette;
    assert.equal(file.who, createHash('sha256').update(key).digest('hex')); assert.deepEqual(file.server, { url: URL_, key });
    assert.equal(p.native.mine.allow[0].app, 'io.github.nannolo45.everyday'); 
    const e = { op: 'op:theirs-1', c: 'shopping', id: 'eve', before: null, after: { id: 'eve', name: 'Mele', updatedAt: Date.now() } };
    p.native.theirs = { data: JSON.stringify({ v: 1, data: { ricette: { who: file.who, edits: [e] } } }) };
    await S(p.page, (s, y) => y.syncNow()); assert.ok(await S(p.page, (s) => Boolean(s.get('shopping', 'eve'))));
    app.dbOf('ricette').sync({ cursor: 0, ops: [e] }); // Everyday got there first
    await p.ctx.unroute(/127\.0\.0\.1/); await S(p.page, (s, y) => y.syncNow()); await settled(p.page);
    assert.equal(app.dbOf('ricette').history('shopping', 'eve').length, 1);
    await until(() => JSON.parse(p.native.mine.data).data.ricette.edits.length === 0, 'emptied');
    p.native.theirs = { data: JSON.stringify({ v: 1, data: { ricette: { who: 'someone else', edits: [{ ...e, op: 'no', id: 'no', after: { id: 'no' } }] } } }) };
    await S(p.page, (s, y) => y.syncNow()); assert.equal(await S(p.page, (s) => Boolean(s.get('shopping', 'no'))), false);
    await p.ctx.close();
  });
  await test('data newer than this version is read, never written', async () => {
    app.dbOf('ricette').sync({ cursor: 0, ops: [{ op: 'newer', c: 'prefs', id: 'contract', before: null, after: { id: 'contract', value: 2, updatedAt: Date.now() } }] });
    await S(b.page, (s, y) => y.syncNow());
    await S(b.page, (s) => { s.upsert('shopping', { id: 'never', name: 'X' }); });
    assert.equal(await S(b.page, (s) => s.has?.('shopping', 'never') || Boolean(s.get('shopping', 'never')) || s.pendingCount() > 0), false);
    app.dbOf('ricette').sync({ cursor: 0, ops: [{ op: 'back', c: 'prefs', id: 'contract', before: null, after: { id: 'contract', value: 1, updatedAt: Date.now() + 5 } }] });
  });
  await test('back to GitHub: the records and the new photos go there', async () => {
    a.cut = false;
    await S(a.page, (s, y) => y.syncNow());
    await a.page.evaluate(() => { location.hash = '#/settings/sync'; }); await a.page.waitForSelector('[data-action=srv-off]');
    await a.page.click('[data-action=srv-off]'); await a.page.click('#confirm[open] [data-confirm=ok]');
    await until(() => S(a.page, (s) => !s.serverOn() && Boolean(s.state.meta.lastSync) && !s.state.meta.dirty), 'left', 120_000);
    assert.ok(JSON.parse(files.get('data/shopping.json')).some((x) => x.id === 'later'));
    assert.ok([...files.keys()].some((p) => p.startsWith('images/r_new-')));
  });
  if (process.env.SHOT) { await b.page.setViewportSize({ width: 390, height: 800 }); await b.page.evaluate(() => { location.hash = '#/settings/sync'; }); await sleep(300); await b.page.screenshot({ path: `${process.env.SHOT}-on.png` }); await a.page.setViewportSize({ width: 390, height: 900 }); await sleep(300); await a.page.screenshot({ path: `${process.env.SHOT}-off.png` }); }
  await a.ctx.close(); await b.ctx.close();
}

// ---------- random: three devices, one with two tabs, dropped lines, lost answers, reloads, server restarts ----------
if (what !== 'move') {
  await test(`random edits for ${SECONDS} s: none lost, every device the same`, async () => {
    const key = app.users.add(`rnd${Date.now()}`); const user = app.users.list().at(-1);
    const gh = fakeGithub(new Map());
    const devs = [await device(gh), await device(gh), await device(gh)]; const tabs = [];
    for (const [i, d] of devs.entries()) {
      await connectSrv(d.page, URL_, key); await settled(d.page); tabs.push({ d, n: `d${i}`, page: d.page });
      await d.ctx.route(/127\.0\.0\.1.*\/api\/sync/, async (r) => { // some requests never leave, some answers get lost
        const x = Math.random();
        if (d.cut || x < 0.1) return r.abort();
        try { const res = await r.fetch(); if (x < 0.25) return await r.abort(); return await r.fulfill({ response: res }); } catch { return r.abort().catch(() => {}); }
      });
    }
    tabs.push({ d: devs[0], n: 'd0b', page: await devs[0].open() });
    const ids = ['x1', 'x2', 'x3']; const last = {}; const tags = new Set(); let n = 0;
    await S(tabs[0].page, (s, y) => { for (const id of ['x1', 'x2', 'x3']) s.upsert('recipes', { id, title: id, tags: [], ingredients: [], steps: [], photos: [], stage: 'fav', photoTried: 1 }); return y.syncNow(); });
    for (const x of tabs) await until(async () => { await S(x.page, (s, y) => y.syncNow()); return S(x.page, (s) => Boolean(s.get('recipes', 'x3'))); }, 'start');
    const end = Date.now() + SECONDS * 1000;
    while (Date.now() < end) {
      const x = tabs[Math.floor(Math.random() * tabs.length)]; const what2 = Math.random(); const id = ids[Math.floor(Math.random() * 3)];
      if (what2 < 0.8) {
        n++; const tag = `${x.n}-${n}`;
        await S(x.page, (s, y, v) => { const r = s.get('recipes', v.id); s.upsert('recipes', { ...r, [v.n]: v.v, tags: [...(r.tags || []), v.tag] }); }, { id, n: x.n, v: n, tag });
        last[`${id} ${x.n}`] = n; tags.add(`${id} ${tag}`);
      } else if (what2 < 0.88) { x.d.cut = !x.d.cut; } else if (what2 < 0.95) { await sleep(30); await x.page.reload(); await x.page.waitForSelector('#view > *'); } else if (what2 < 0.97) { app.close(); await sleep(200); await startServer(); }
      await sleep(Math.random() * 60);
    }
    for (const d of devs) { d.cut = false; await d.ctx.unroute(/127\.0\.0\.1.*\/api\/sync/); }
    for (let k = 0; k < 3; k++) for (const x of tabs) await S(x.page, (s, y) => y.syncNow());
    for (const x of tabs) await settled(x.page);
    for (const x of tabs) await S(x.page, (s, y) => y.syncNow());
    const states = await Promise.all(tabs.map((x) => S(x.page, (s) => s.live('recipes').sort((p, q) => (p.id < q.id ? -1 : 1)))));
    for (const s of states) assert.deepEqual(s, states[0]);
    const by = Object.fromEntries(states[0].map((r) => [r.id, r]));
    for (const [k, v] of Object.entries(last)) { const [id, f] = k.split(' '); assert.equal(by[id][f], v, k); }
    for (const k of tags) { const [id, tag] = k.split(' '); assert.ok(by[id].tags.includes(tag), `lost ${k}`); }
    console.log(`      ${n} edits, ${app.dbOf(user).rev()} versions on the server`);
    for (const d of devs) await d.ctx.close();
  });
}
await browser.close(); site.close(); app.close(); rmSync(dir, { recursive: true, force: true });
console.log(fails ? `${fails} failed` : 'all passed');
process.exit(fails || process.exitCode ? 1 : 0);
