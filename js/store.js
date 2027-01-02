// Local storage (IndexedDB) and conflict-free merging of collections.
// Every record: {id, updatedAt, deleted?}. Merge = newest updatedAt wins per id.
// (v62) With your own server (js/server.js) every edit is also queued, one by one, until the server has it: see «your own
// server» below. That part is Everyday's (its js/store.js, v142), with one connection instead of three.
import { mergeEdit, same } from './merge.js';

export const COLLECTIONS = ['recipes', 'pantry', 'shopping', 'queue', 'folders', 'devices', 'tagdefs', 'prefs', 'shops', 'foods'];

// Data contract with Everyday (handoff Nov 2026): the highest version of the shared files this app understands.
// The version is the prefs record {id: 'contract', value}. If another app raised it, this one keeps reading
// but doesn't write the shared collections until it's updated.
export const CONTRACT = 1;
export const SHARED_FILES = ['shopping', 'shops', 'prefs', 'pantry', 'foods'];
export function contractInData() {
  const rec = (state.prefs || []).find((p) => p && p.id === 'contract' && !p.deleted);
  return Number(rec?.value) || 0;
}
const TOMBSTONE_TTL = 90 * 24 * 3600 * 1000;

const DB_NAME = 'ricette';
const STORE = 'kv';
let dbPromise = null;

function openDb() {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => resolve(null);
  });
}

async function db() { return (dbPromise ||= openDb()); }

export async function kvGet(key) {
  const d = await db();
  if (!d) return undefined;
  return new Promise((resolve, reject) => {
    const r = d.transaction(STORE).objectStore(STORE).get(key);
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

export async function kvSet(key, value) {
  const d = await db();
  if (!d) return;
  return new Promise((resolve, reject) => {
    const tx = d.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put(value, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

// Keys in the local store starting with a prefix (e.g. the photo blobs "img:…")
export async function kvKeys(prefix = '') {
  const d = await db();
  if (!d) return [];
  return new Promise((resolve) => {
    const req = d.transaction(STORE).objectStore(STORE).getAllKeys();
    req.onsuccess = () => resolve(req.result.filter((k) => String(k).startsWith(prefix)));
    req.onerror = () => resolve([]);
  });
}

export async function kvDel(key) {
  const d = await db();
  if (!d) return;
  return new Promise((resolve, reject) => {
    const tx = d.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).delete(key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

// Change one value from what it is now, in one step: two changes at once never lose each other's.
export async function kvChange(key, fn) {
  const d = await db();
  if (!d) return;
  return new Promise((resolve, reject) => {
    const tx = d.transaction(STORE, 'readwrite'); const s = tx.objectStore(STORE);
    const r = s.get(key);
    r.onsuccess = () => s.put(fn(r.result), key);
    tx.oncomplete = () => resolve();
    tx.onerror = tx.onabort = () => reject(tx.error);
  });
}
// Several things at once, all or nothing. `fn` gets the object store.
async function kvAll(fn) {
  const d = await db();
  if (!d) return;
  await new Promise((resolve, reject) => {
    const tx = d.transaction(STORE, 'readwrite');
    fn(tx.objectStore(STORE));
    tx.oncomplete = () => resolve();
    tx.onerror = tx.onabort = () => reject(tx.error);
  });
}
// Every value whose key starts with `prefix`, in key order.
async function kvWith(prefix) {
  const d = await db();
  if (!d) return [];
  return new Promise((resolve, reject) => {
    const r = d.transaction(STORE).objectStore(STORE).getAll(IDBKeyRange.bound(prefix, `${prefix}\uffff`));
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

export const state = {
  recipes: [], pantry: [], shopping: [], queue: [], folders: [], devices: [], tagdefs: [], prefs: [], shops: [], foods: [],
  settings: { lang: '', owner: '', repo: '', branch: 'main', token: '', remindDays: 3, deviceId: '', serverUrl: '', serverKey: '' },
  meta: { dirty: false, lastSync: null, lastError: null },
};

const listeners = new Set();
export function onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }
function emit(kind) { for (const fn of listeners) fn(kind); }

export async function load() {
  for (const c of COLLECTIONS) state[c] = (await kvGet(c)) || [];
  Object.assign(state.settings, (await kvGet('settings')) || {});
  Object.assign(state.meta, (await kvGet('meta')) || {});
  if (serverOn()) await loadServerSide();
}

export function uid() {
  if (globalThis.crypto?.randomUUID) return crypto.randomUUID().replace(/-/g, '').slice(0, 16);
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
}

export function live(collection) { return state[collection].filter((x) => !x.deleted); }
export function get(collection, id) { return state[collection].find((x) => x.id === id && !x.deleted); }

let lastStamp = 0;
function stamp() { lastStamp = Math.max(Date.now(), lastStamp + 1); return lastStamp; }

export function upsert(collection, item, { silent = false } = {}) {
  const rec = { ...item, updatedAt: stamp() };
  if (serverOn() && frozen(collection)) return rec;
  const list = state[collection];
  const i = list.findIndex((x) => x.id === rec.id);
  if (i >= 0) list[i] = rec; else list.push(rec);
  persist(collection, silent, rec);
  return rec;
}

export function remove(collection, id) {
  const list = state[collection];
  const i = list.findIndex((x) => x.id === id);
  if (i < 0 || (serverOn() && frozen(collection))) return;
  list[i] = { id, deleted: true, updatedAt: stamp() };
  persist(collection, false, list[i]);
}

function persist(collection, silent, rec) {
  state.meta.dirty = true;
  if (serverOn()) {
    const edit = queueEdit(collection, rec);
    kvAll((s) => { putWhole(s, collection); s.put(edit, edit.key); s.put(state.meta, 'meta'); }).catch((e) => console.error('Not saved on this device', e));
  } else {
    kvSet(collection, state[collection]);
    kvSet('meta', state.meta);
  }
  if (!silent) emit(collection);
}

// A sync merges every collection; only tell the app (and redraw the page) when something actually changed.
export async function replaceCollection(collection, items) {
  const same = JSON.stringify(items) === JSON.stringify(state[collection]);
  state[collection] = items;
  if (same) return;
  await kvSet(collection, items);
  emit(collection);
}

export async function saveSettings(patch) {
  Object.assign(state.settings, patch);
  await kvSet('settings', state.settings);
  emit('settings');
}

export async function saveMeta(patch) {
  const before = `${state.meta.dirty}|${state.meta.lastError}`;
  Object.assign(state.meta, patch);
  await kvSet('meta', state.meta);
  // the time of the last sync alone changes nothing on screen but the badge
  emit(before === `${state.meta.dirty}|${state.meta.lastError}` ? 'meta-time' : 'meta');
}

export function mergeLists(a = [], b = []) {
  const map = new Map();
  for (const x of [...a, ...b]) {
    if (!x || !x.id) continue;
    const y = map.get(x.id);
    if (!y || (x.updatedAt || 0) > (y.updatedAt || 0)) map.set(x.id, x);
  }
  return [...map.values()];
}

export function purgeTombstones(list, now = Date.now()) {
  return list.filter((x) => !x.deleted || now - (x.updatedAt || 0) < TOMBSTONE_TTL);
}

export function serialize(list) {
  const sorted = [...list].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return JSON.stringify(sorted, null, 1) + '\n';
}

// ---------- (v62) your own server ----------
// Every edit becomes an entry of its own, {before, after}, written to this device's storage together with the change
// itself and taken off only when the server says it has it. So an edit made offline, or sent just as the line drops,
// is sent again (the server counts it once), and the server can join it with what another device did (merge.js).
//
// Each tab has its own copy of the data in memory and writes whole collections, so a collection is always saved with
// the position in the server's changes it goes up to (`cur:<collection>`): a tab left behind can at worst make the
// app fetch something twice. Edits waiting are separate entries, so no tab can ever overwrite another's.
const OP = 'op:'; const CUR = 'cur:';
const L = { pending: [], seen: new Map(), cursor: 0, tag: '', lastKey: 0 };
export const serverOn = () => Boolean(state.settings.serverUrl && state.settings.serverKey);
export const linkTo = () => ({ url: state.settings.serverUrl, key: state.settings.serverKey });
// The data is newer than this version understands: read, never written.
const frozen = (c) => SHARED_FILES.includes(c) && contractInData() > CONTRACT;
const tab = uid();
const copy = (x) => JSON.parse(JSON.stringify(x));
const nameOf = (c, id) => `${c}/${id}`;
const byId = (x, y) => (x.id < y.id ? -1 : x.id > y.id ? 1 : 0);

// What each record looked like when last saved: an edit's `before`, whatever the code did to the object meanwhile.
function remember() {
  L.seen.clear();
  for (const c of COLLECTIONS) for (const x of state[c]) L.seen.set(nameOf(c, x.id), JSON.stringify(x));
}
function newKey() { L.lastKey = Math.max(Date.now(), L.lastKey + 1); return `${OP}${String(L.lastKey).padStart(15, '0')}-${tab}`; }
function queueEdit(c, rec, more = null) {
  const k = nameOf(c, rec.id); const was = L.seen.get(k); const now = JSON.stringify(rec);
  const edit = { key: newKey(), c, id: rec.id, before: was && !more ? JSON.parse(was) : null, after: JSON.parse(now), ...more };
  L.seen.set(k, now);
  L.pending.push(edit);
  return edit;
}
function putWhole(s, c) { s.put(state[c], c); s.put({ cursor: L.cursor, tag: L.tag, tab }, CUR + c); }
// A collection that didn't change only moves its position forward, unless another tab saved it last.
function putPosition(s, c) {
  const r = s.get(CUR + c);
  r.onsuccess = () => { if (r.result?.tab === tab) s.put({ cursor: L.cursor, tag: L.tag, tab }, CUR + c); else putWhole(s, c); };
}
const noEdits = (s) => s.delete(IDBKeyRange.bound(OP, `${OP}\uffff`));
const noPositions = (s) => s.delete(IDBKeyRange.bound(CUR, `${CUR}\uffff`));

async function loadServerSide() {
  const d = await db();
  let from = null;
  if (d) {
    const got = {};
    await new Promise((resolve, reject) => {
      const tx = d.transaction(STORE); const s = tx.objectStore(STORE);
      for (const c of COLLECTIONS) for (const k of [c, CUR + c]) { const r = s.get(k); r.onsuccess = () => { got[k] = r.result; }; }
      tx.oncomplete = () => resolve(); tx.onerror = () => reject(tx.error);
    });
    for (const c of COLLECTIONS) {
      state[c] = got[c] || [];
      const cur = got[CUR + c] || { cursor: 0, tag: '' };
      if (!from || cur.cursor < from.cursor) from = cur;
    }
    L.pending = await kvWith(OP);
  }
  L.cursor = from?.cursor || 0; L.tag = from?.tag || '';
  L.lastKey = Math.max(0, ...L.pending.map((p) => Number(p.key.slice(OP.length, OP.length + 15)) || 0));
  // An edit waiting here may be missing from a collection another tab saved after it.
  for (const p of L.pending) setRecord(p.c, mergeEdit(p.before, p.after, state[p.c].find((x) => x.id === p.id) || null, null, p.c).rec);
  remember();
}
function setRecord(c, rec) {
  const i = state[c].findIndex((x) => x.id === rec.id);
  if (i >= 0) state[c][i] = copy(rec); else state[c].push(copy(rec));
}

// Waiting to go up (an edit made just before the data became too new for this version stays here).
export const pendingCount = () => (serverOn() ? L.pending.filter((p) => !frozen(p.c)).length : 0);
export const serverPosition = () => ({ cursor: L.cursor, tag: L.tag });
// The edits to send next, oldest first; those another tab left behind included.
export async function nextEdits(max = 500, maxChars = 4_000_000) {
  const mine = new Set(L.pending.map((p) => p.key));
  const others = (await kvWith(OP)).filter((p) => !mine.has(p.key));
  const all = [...L.pending, ...others].filter((p) => !frozen(p.c)).sort((a, b) => (a.key < b.key ? -1 : 1));
  const out = []; let n = 0;
  for (const p of all) { n += JSON.stringify(p).length; if (out.length && (out.length >= max || n > maxChars)) break; out.push(p); }
  return out;
}

// The server's answer: its records, with the edits still waiting here put back on top.
export async function takeFromServer({ records, cursor, tag }, sent) {
  const done = new Set(sent.map((p) => p.key));
  L.pending = L.pending.filter((p) => !done.has(p.key));
  const waiting = new Map();
  for (const p of L.pending) { const k = nameOf(p.c, p.id); if (!waiting.has(k)) waiting.set(k, []); waiting.get(k).push(p); }
  const index = new Map(); const touched = new Set();
  for (const { c, rec: got } of records) {
    if (!COLLECTIONS.includes(c) || !got?.id) continue;
    const k = nameOf(c, got.id);
    let rec = got;
    for (const p of waiting.get(k) || []) rec = mergeEdit(p.before, p.after, rec, null, c).rec;
    const was = L.seen.get(k);
    if (was && same(JSON.parse(was), rec)) continue;
    const text = JSON.stringify(rec);
    if (!index.has(c)) index.set(c, new Map(state[c].map((x) => [x.id, x])));
    index.get(c).set(rec.id, JSON.parse(text));
    L.seen.set(k, text);
    touched.add(c);
  }
  // Same order every time (by id), on every device. A new list: nothing on screen holds a half-changed one.
  for (const c of touched) state[c] = [...index.get(c).values()].sort(byId);
  L.cursor = cursor; L.tag = tag;
  await kvAll((s) => {
    for (const c of COLLECTIONS) if (touched.has(c)) putWhole(s, c); else putPosition(s, c);
    for (const k of done) s.delete(k);
  });
  for (const c of touched) emit(c);
}

// Everything here goes up (again): the first time, or when the server isn't where this device left it (restored from
// a backup). `moved`: these records come from the GitHub repository the server was filled from. `more`: what is in the
// repository, to be joined with what is here first.
export async function sendEverything({ url = null, key = null, moved = false, more = {} } = {}) {
  for (const [c, list] of Object.entries(more)) state[c] = mergeLists(list, state[c]);
  if (url) { L.pending = []; Object.assign(state.settings, { serverUrl: url, serverKey: key }); }
  L.cursor = 0; L.tag = '';
  const waiting = new Set(L.pending.map((p) => nameOf(p.c, p.id)));
  const fresh = [];
  for (const c of COLLECTIONS) for (const x of state[c]) if (!frozen(c) && !waiting.has(nameOf(c, x.id))) fresh.push(queueEdit(c, x, { before: null, ...(moved ? { moved: true } : {}) }));
  Object.assign(state.meta, { dirty: true }, url ? { lastSync: null, lastError: null, fileSizes: null } : {});
  await kvAll((s) => {
    if (url) { noEdits(s); s.put(state.settings, 'settings'); }
    for (const c of COLLECTIONS) putWhole(s, c);
    for (const p of fresh) s.put(p, p.key);
    s.put(state.meta, 'meta');
  });
  if (url) emit('settings');
}
// Leaving the server: the data stays on this device, the connection and its positions go. Never with edits waiting.
export async function forgetServer() {
  Object.assign(state.settings, { serverUrl: '', serverKey: '' });
  Object.assign(L, { pending: [], cursor: 0, tag: '' });
  L.seen.clear();
  Object.assign(state.meta, { dirty: true, lastSync: null, lastError: null });
  await kvAll((s) => { noEdits(s); noPositions(s); s.delete('took'); s.put(state.settings, 'settings'); s.put(state.meta, 'meta'); });
  emit('settings');
}
// Emptying this device: all of it in one step, so that what is gone here is never taken for something deleted.
export async function emptyCollections() {
  Object.assign(L, { pending: [], cursor: 0, tag: '' });
  L.seen.clear();
  for (const c of COLLECTIONS) state[c] = [];
  await kvAll((s) => { noEdits(s); noPositions(s); for (const c of COLLECTIONS) s.put([], c); });
  for (const c of COLLECTIONS) emit(c);
}

// Edits still waiting in Everyday on the same phone (neighbours.js): here they wait too, under the name they have
// there, so whichever app reaches the server first brings them and the other's copy counts for nothing.
export const waitingEdits = () => L.pending.filter((p) => !p.theirs && !p.moved).map((p) => ({ op: p.op || p.key, c: p.c, id: p.id, before: p.before, after: p.after }));
export async function takeWaiting(offered) {
  const took = new Set((await kvGet('took')) || []); const here = new Set(L.pending.map((p) => p.op || p.key));
  const edits = []; const touched = new Set(); const names = [];
  for (const e of offered) {
    const c = e?.c;
    if (typeof e?.op !== 'string' || !e.after?.id || e.after.id !== e.id || (e.before && e.before.id !== e.id) || !COLLECTIONS.includes(c) || frozen(c)) continue;
    names.push(e.op);
    if (took.has(e.op) || here.has(e.op)) continue;
    const key = newKey();
    setRecord(c, mergeEdit(e.before, e.after, state[c].find((x) => x.id === e.id) || null, null, c).rec);
    L.seen.set(nameOf(c, e.id), JSON.stringify(state[c].find((x) => x.id === e.id)));
    const edit = { key, op: e.op, theirs: true, c, id: e.id, before: e.before || null, after: e.after };
    L.pending.push(edit); edits.push(edit); touched.add(c);
  }
  if (!edits.length && names.length === took.size) return 0;
  if (edits.length) state.meta.dirty = true;
  await kvAll((s) => { for (const c of touched) putWhole(s, c); for (const p of edits) s.put(p, p.key); s.put(names, 'took'); if (edits.length) s.put(state.meta, 'meta'); });
  for (const c of touched) emit(c);
  return edits.length;
}
