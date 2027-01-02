// Two-way sync of local collections with JSON files in a GitHub repository.
// (v62) Or with your own server: js/server.js. Which one is decided by the settings (serverOn).
import {
  state, COLLECTIONS, CONTRACT, SHARED_FILES, contractInData, mergeLists, purgeTombstones, serialize, replaceCollection, saveMeta, kvGet, kvSet, kvDel, kvKeys, kvChange, serverOn, pendingCount,
} from './store.js';
import { putServerBlob, putServerFile, serverBlob, serverBlobs, serverFile, SyncError, syncWithServer } from './server.js';
import { readNeighbours } from './neighbours.js';

export const PATHS = {
  recipes: 'data/recipes.json',
  pantry: 'data/pantry.json',
  shopping: 'data/shopping.json',
  queue: 'data/import-queue.json',
  folders: 'data/folders.json',
  devices: 'push/devices.json',
  tagdefs: 'data/tags.json',
  prefs: 'data/prefs.json',
  // shared with Everyday (same format): where things can be bought
  shops: 'data/shops.json',
  // the user's own foods and extra names for built-in ones (v40): Ricette writes, Everyday reads
  foods: 'data/foods.json',
};
const VAPID_PATH = 'push/vapid.json';
const VAPID_ON_SERVER = 'data/vapid.json'; // the server only takes data/…

export function githubConfigured() {
  const s = state.settings;
  return Boolean(s.owner && s.repo && s.token);
}
// The data has a home outside this device: the server, or the GitHub repository.
export function isConfigured() { return serverOn() || githubConfigured(); }

function branch() { return state.settings.branch || 'main'; }

// v60: a connection that is there but carries nothing (weak signal, a Wi-Fi that wants a login) must not leave a
// sync hanging: reads give up after a minute and count as offline. Uploads (photos, books) get no limit: they can be slow.
const READ_TIMEOUT = 60_000;

function api(path, init = {}) {
  const s = state.settings;
  const reading = !init.method || init.method === 'GET';
  const signal = init.signal || (reading && typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(READ_TIMEOUT) : undefined);
  const url = `https://api.github.com/repos/${encodeURIComponent(s.owner.trim())}/${encodeURIComponent(s.repo.trim())}${path ? '/' + path : ''}`;
  return fetch(url, {
    ...init,
    signal,
    cache: 'no-store',
    headers: {
      Authorization: `Bearer ${s.token.trim()}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      ...(init.headers || {}),
    },
  });
}

function fail(res) {
  if (res.status === 401) return new SyncError('auth', 401);
  if (res.status === 403) return new SyncError('forbidden', 403);
  if (res.status === 404) return new SyncError('notfound', 404);
  return new SyncError('http', res.status);
}

function b64decode(b64) {
  const bin = atob(b64.replace(/\s/g, ''));
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

function b64encode(text) {
  const bytes = new TextEncoder().encode(text);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

// `strict` (the move to the server): a file that isn't a valid list stops it, instead of counting as empty.
async function getFile(path, strict = false) {
  const ref = encodeURIComponent(branch());
  const res = await api(`contents/${path}?ref=${ref}`);
  if (res.status === 404) return { sha: null, data: [], text: '[]', size: 0 };
  if (!res.ok) throw fail(res);
  const meta = await res.json();
  let text;
  if (meta.content) text = b64decode(meta.content);
  else {
    // Files over 1 MB come without inline content.
    const raw = await api(`contents/${path}?ref=${ref}`, { headers: { Accept: 'application/vnd.github.raw' } });
    if (!raw.ok) throw fail(raw);
    text = await raw.text();
  }
  let data = [];
  try { data = JSON.parse(text); } catch { data = null; }
  if (strict && !Array.isArray(data)) throw new SyncError('badfile');
  return { sha: meta.sha, data: Array.isArray(data) ? data : [], size: meta.size ?? text.length };
}

// Returns the new file's sha, or null when someone else wrote first.
async function putFile(path, text, sha) {
  const body = { message: `app: update ${path}`, content: b64encode(text), branch: branch() };
  if (sha) body.sha = sha;
  const res = await api(`contents/${path}`, {
    method: 'PUT', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' },
  });
  if (res.status === 409 || res.status === 422) return null; // someone else wrote first
  if (!res.ok) throw fail(res);
  let out = {};
  try { out = await res.json(); } catch { /* no body */ }
  return out?.content?.sha || 'unknown';
}

// What each data file looked like on GitHub at our last sync (sha + content), per repository and branch,
// so a sync only downloads files whose sha changed. One directory listing per folder tells us the shas.
const CACHE_PREFIX = 'gh:';
function cacheKey(path) {
  const s = state.settings;
  return `${CACHE_PREFIX}${String(s.owner || '').trim().toLowerCase()}/${String(s.repo || '').trim().toLowerCase()}@${branch()}:${path}`;
}
export async function clearFileCache() {
  for (const k of await kvKeys(CACHE_PREFIX)) await kvDel(k);
}

async function listFiles() {
  const ref = encodeURIComponent(branch());
  const dirs = [...new Set(Object.values(PATHS).map((p) => p.slice(0, p.lastIndexOf('/'))))];
  const files = new Map();
  const listed = new Set();
  for (const dir of dirs) {
    const res = await api(`contents/${dir}?ref=${ref}`);
    if (res.status === 404) continue; // folder not there (yet): those files are fetched one by one
    if (!res.ok) throw fail(res);
    const list = await res.json();
    if (!Array.isArray(list)) continue;
    listed.add(dir);
    for (const f of list) if (f && f.type === 'file') files.set(f.path, { sha: f.sha, size: f.size });
  }
  return { files, listed };
}

const byteLength = (text) => new TextEncoder().encode(text).length;

async function syncCollection(c, listing, sizes, readOnly = false) {
  const path = PATHS[c];
  for (let attempt = 0; attempt < 4; attempt++) {
    let remote = null;
    if (attempt === 0 && listing && listing.listed.has(path.slice(0, path.lastIndexOf('/')))) {
      const info = listing.files.get(path);
      if (!info) remote = { sha: null, data: [], size: 0 };
      else {
        const cached = await kvGet(cacheKey(path));
        if (cached && cached.sha === info.sha) {
          try { remote = { sha: info.sha, data: JSON.parse(cached.text), size: info.size, cached: true }; } catch { remote = null; }
        }
      }
    }
    if (!remote) remote = await getFile(path);
    const merged = purgeTombstones(mergeLists(remote.data, state[c]));
    const text = serialize(merged);
    const remoteText = serialize(remote.data);
    if (text !== remoteText && !readOnly) {
      const sha = await putFile(path, text, remote.sha);
      if (!sha) continue;
      await kvSet(cacheKey(path), { sha, text });
      sizes[path] = byteLength(text);
    } else {
      if (!remote.cached && remote.sha) await kvSet(cacheKey(path), { sha: remote.sha, text: remoteText });
      if (remote.sha) sizes[path] = remote.size ?? byteLength(remoteText);
    }
    // Merge again with whatever changed locally while we were talking to GitHub.
    await replaceCollection(c, mergeLists(merged, state[c]));
    return;
  }
  throw new SyncError('conflict');
}

async function blobToBase64(blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

// Photos taken/added on this device wait in IndexedDB until they're uploaded.
async function uploadPendingPhotos() {
  for (const path of (await kvGet('pendingPhotos')) || []) {
    const blob = await kvGet(`img:${path}`);
    if (blob) {
      if (serverOn()) { if (!(await putServerBlob(path, blob))) continue; } else {
        const res = await api(`contents/${path}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ message: `app: add ${path}`, content: await blobToBase64(blob), branch: branch() }),
        });
        if (res.status === 401 || res.status === 403) throw fail(res);
        // 422 = file already there (e.g. uploaded before a crash): fine.
        if (!res.ok && res.status !== 422) continue;
      }
    }
    // off the list, keeping what was added meanwhile
    await kvChange('pendingPhotos', (list) => (list || []).filter((p) => p !== path));
    if (path.startsWith('books/')) await kvDel(`img:${path}`); // books are only kept until they're uploaded
  }
}

export async function fetchPhotoBlob(path) {
  if (serverOn()) return serverBlob(path);
  if (!githubConfigured()) return null;
  return githubBlob(path);
}
async function githubBlob(path) {
  const res = await api(`contents/${path}?ref=${encodeURIComponent(branch())}`, { headers: { Accept: 'application/vnd.github.raw' } });
  if (!res.ok) return null;
  return res.blob();
}

let running = null;
let again = false;
let paused = false;
const wanted = () => { if (paused) throw new SyncError('stopped'); };
// While the device is emptied or moves elsewhere nothing syncs, and a sync already on its way ends first.
export async function pauseSync() { paused = true; await running; }
export function resumeSync() { paused = false; }

export function syncNow() {
  if (paused || !isConfigured()) return Promise.resolve({ skipped: true });
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return Promise.resolve({ offline: true });
  if (running) { again = true; return running; }
  running = (async () => {
    try {
      do {
        again = false;
        if (serverOn()) {
          await readNeighbours();
          await uploadPendingPhotos();
          wanted();
          await syncWithServer(wanted);
          await saveMeta({ dirty: again || pendingCount() > 0, lastSync: Date.now(), lastError: null, contractNewer: contractInData() > CONTRACT });
          continue;
        }
        await uploadPendingPhotos();
        wanted();
        let listing = null;
        try { listing = await listFiles(); } catch (e) { if (e instanceof SyncError && (e.code === 'auth' || e.code === 'forbidden')) throw e; listing = null; }
        const sizes = {};
        let newer = contractInData() > CONTRACT;
        for (const c of COLLECTIONS) {
          wanted();
          await syncCollection(c, listing, sizes, newer && SHARED_FILES.includes(c));
          if (c === 'prefs') newer = contractInData() > CONTRACT; // the prefs just arrived: check again
        }
        // still dirty if another sync was requested (local edit) meanwhile
        await saveMeta({ dirty: again, lastSync: Date.now(), lastError: null, fileSizes: sizes, contractNewer: newer });
      } while (again && !paused);
      return { ok: true };
    } catch (e) {
      if (e?.code === 'stopped') return { skipped: true };
      const timeout = e && (e.name === 'TimeoutError' || e.name === 'AbortError');
      const code = e instanceof SyncError ? e.code : (e instanceof TypeError || timeout ? 'network' : 'unknown');
      await saveMeta({ lastError: code });
      return { error: code };
    } finally {
      running = null;
    }
  })();
  return running;
}

// Keys that identify this app to browser push services. Created once by the
// first device that turns on notifications, stored in the (private) repo.
function b64url(bytes) {
  let bin = '';
  for (const b of new Uint8Array(bytes)) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function newVapidKeys() {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const publicKey = b64url(await crypto.subtle.exportKey('raw', pair.publicKey));
  const privateKey = (await crypto.subtle.exportKey('jwk', pair.privateKey)).d;
  return { publicKey, text: JSON.stringify({ publicKey, privateKey, subject: 'mailto:ricette@users.noreply.github.com' }, null, 1) + '\n' };
}
export async function getOrCreateVapidPublicKey() {
  if (serverOn()) {
    const f = await serverFile(VAPID_ON_SERVER);
    if (f.text) return JSON.parse(f.text).publicKey;
    const made = await newVapidKeys();
    return (await putServerFile(VAPID_ON_SERVER, made.text, null)) ? made.publicKey : getOrCreateVapidPublicKey();
  }
  const ref = encodeURIComponent(branch());
  const res = await api(`contents/${VAPID_PATH}?ref=${ref}`);
  if (res.ok) {
    const meta = await res.json();
    return JSON.parse(b64decode(meta.content)).publicKey;
  }
  if (res.status !== 404) throw fail(res);
  const { publicKey, text } = await newVapidKeys();
  const put = await api(`contents/${VAPID_PATH}`, {
    method: 'PUT', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ message: 'app: create notification keys', content: b64encode(text), branch: branch() }),
  });
  if (put.status === 422 || put.status === 409) return getOrCreateVapidPublicKey(); // another device was faster
  if (!put.ok) throw fail(put);
  return publicKey;
}

export function isSyncing() { return Boolean(running); }

export async function testConnection() {
  if (!githubConfigured()) return { error: 'missing' };
  try {
    const res = await api('');
    if (!res.ok) return { error: fail(res).code };
    const repo = await res.json();
    if (!repo.permissions?.push) return { error: 'readonly' };
    return { ok: true, private: repo.private };
  } catch {
    return { error: 'network' };
  }
}

// ---------- (v62) from the repository to your own server, and back ----------

// Every data file as it is in the repository now: {collection: records}. Throws when one can't be read.
export async function readWholeRepo() {
  const out = {};
  for (const c of COLLECTIONS) out[c] = (await getFile(PATHS[c], true)).data;
  return out;
}
// The photos and books in the repository: path → size. (The folder listing stops at 1,000 files; this doesn't.)
async function repoBlobs() {
  const res = await api(`git/trees/${encodeURIComponent(branch())}?recursive=1`);
  if (!res.ok) throw fail(res);
  const { tree, truncated } = await res.json();
  if (truncated) throw new SyncError('http');
  // books/.progress is the importer's own
  return new Map(tree.filter((f) => f.type === 'blob' && /^(images|books)(\/[\w-][\w.-]*)+$/.test(f.path)).map((f) => [f.path, f.size]));
}
// Copies the photos and books the server doesn't have yet, so one that stopped halfway goes on from there. What this
// device already holds is sent from here; the rest is downloaded first.
export async function copyBlobs(to, progress = () => {}) {
  const there = new Set((await serverBlobs('', to)).map((f) => f.path));
  const all = await repoBlobs();
  const todo = [...all].filter(([path]) => !there.has(path));
  let done = all.size - todo.length;
  progress(done, all.size);
  const one = async () => {
    for (let f = todo.pop(); f; f = todo.pop()) {
      const [path, size] = f;
      let blob = await kvGet(`img:${path}`);
      if (blob?.size !== size) blob = await githubBlob(path);
      if (blob?.size !== size) throw new SyncError('http');
      if (size && !(await putServerBlob(path, blob, to))) throw new SyncError('srv');
      progress(++done, all.size);
    }
  };
  // one that fails stops the others too, and only then is it told: no «copying…» after the error
  const ends = await Promise.allSettled([0, 1, 2, 3].map(() => one().catch((e) => { todo.length = 0; throw e; })));
  const bad = ends.find((x) => x.status === 'rejected');
  if (bad) throw bad.reason;
}
// The keys for notifications, the same ones: with new ones every device would silently stop getting them.
export async function copyVapid(to) {
  if ((await serverFile(VAPID_ON_SERVER, to)).text) return;
  const res = await api(`contents/${VAPID_PATH}?ref=${encodeURIComponent(branch())}`);
  if (res.status === 404) return;
  if (!res.ok) throw fail(res);
  const text = b64decode((await res.json()).content);
  JSON.parse(text);
  await putServerFile(VAPID_ON_SERVER, text, null, to);
}
// Going back to GitHub: the photos on this device that the repository doesn't have wait to go up there.
export async function queueMissingPhotos() {
  const there = await repoBlobs();
  const missing = (await kvKeys('img:images/')).map((k) => k.slice(4)).filter((p) => !there.has(p));
  await kvChange('pendingPhotos', (list) => [...new Set([...(list || []), ...missing])]);
}
