// server.js (v62): your own server (Everyday's, server/ in nannolo45/everyday-app) in place of the GitHub repository.
// The edits waiting on this device go up, what the other devices changed comes down, in one request; an open line
// (`live`) says when something changed elsewhere, so it shows here within a second or so.
// Everyday's js/server.js (v142), with one connection, plus the photos and books.
import { linkTo, nextEdits, pendingCount, sendEverything, serverOn, serverPosition, state, takeFromServer } from './store.js';

export class SyncError extends Error {
  constructor(code, status) { super(code); this.code = code; this.status = status; }
}

// «casa.example.org» → «https://casa.example.org»; null when it can't be an address.
export function cleanUrl(text) {
  const s = String(text || '').trim();
  if (!s) return null;
  try { const u = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`); return `${u.origin}${u.pathname.replace(/\/+$/, '')}`; } catch { return null; }
}
export const serverName = () => { try { const u = new URL(linkTo().url); return u.host + (u.pathname === '/' ? '' : u.pathname); } catch { return ''; } };

async function call(method, path, body, to = null) {
  const { url, key } = to || linkTo();
  const res = await fetch(`${url}/api/${path}`, {
    method, cache: 'no-store', signal: AbortSignal.timeout?.(45_000),
    headers: { Authorization: `Bearer ${key}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (res.status === 401) throw new SyncError('srvKey', 401);
  let json = null;
  try { json = await res.json(); } catch { /* not ours: a proxy's page, a Wi-Fi login */ }
  if (json === null || (!res.ok && res.status !== 404 && res.status !== 409)) throw new SyncError('srv', res.status);
  return { status: res.status, json };
}

// Is this an Everyday server, and does it know the key?
export async function tryServer(to) {
  if (location.protocol === 'https:' && to.url.startsWith('http:') && !/^http:\/\/(localhost|127\.0\.0\.1)(:|$)/.test(to.url)) return { error: 'srvHttps' };
  try {
    const { json } = await call('GET', 'me', null, to);
    return typeof json.rev === 'number' ? { ok: true, rev: json.rev, blobs: Boolean(json.blobs) } : { error: 'srvNot' };
  } catch (e) { return { error: e.code === 'srvKey' ? 'srvKey' : e.code ? 'srvNot' : 'srvReach' }; }
}

const device = () => `${window.Capacitor?.isNativePlatform?.() ? 'app' : 'browser'} ${/Android|iPhone|iPad|Windows|Mac|Linux/.exec(navigator.userAgent)?.[0] || ''}`.trim();

// `check` throws when this sync is no longer wanted (the device is being emptied, or moved elsewhere).
export async function syncWithServer(check) {
  let resets = 0;
  for (;;) {
    const edits = await nextEdits();
    const ops = edits.map((p) => ({ op: p.op || p.key, c: p.c, id: p.id, before: p.before, after: p.after, ...(p.moved ? { moved: true } : {}) }));
    const { json } = await call('POST', 'sync', { device: device(), ...serverPosition(), ops });
    check();
    if (json.reset && resets++ < 2) { await sendEverything(); continue; }
    if (!Array.isArray(json.records) || typeof json.cursor !== 'number') throw new SyncError('srv');
    await takeFromServer(json, edits);
    check();
    if (!json.more && !pendingCount()) return;
  }
}
// The collections it has: what tells Ricette's data, Everyday's and Palestra's apart.
export async function idsAt(to = null) { return (await call('GET', 'ids', null, to)).json; }

// ---------- photos and books: the bytes as they are ----------
export async function serverBlob(path) {
  const { url, key } = linkTo();
  const res = await fetch(`${url}/api/blob?path=${encodeURIComponent(path)}`, { signal: AbortSignal.timeout?.(60_000), headers: { Authorization: `Bearer ${key}` } });
  return res.ok && !/json|html/.test(res.headers.get('Content-Type') || '') ? res.blob() : null;
}
// No time limit: a book over a weak signal is slow. False = the server won't ever take this one (its name, its size).
export async function putServerBlob(path, blob, to = null) {
  const { url, key } = to || linkTo();
  const res = await fetch(`${url}/api/blob?path=${encodeURIComponent(path)}`, { method: 'PUT', headers: { Authorization: `Bearer ${key}` }, body: blob });
  if (res.status === 401) throw new SyncError('srvKey', 401);
  let json = null;
  try { json = await res.json(); } catch { /* not ours */ }
  if (res.ok && json?.ok && json.size === blob.size) return true;
  if (res.status === 400 && json?.error) return false;
  throw new SyncError('srv', res.status);
}
export async function serverBlobs(prefix = '', to = null) { return (await call('GET', `blobs?prefix=${encodeURIComponent(prefix)}`, null, to)).json; }

// ---------- files: the keys for notifications ----------
export async function serverFile(path, to = null) {
  const { status, json } = await call('GET', `file?path=${encodeURIComponent(path)}`, null, to);
  return status === 404 ? { sha: null, text: null } : { sha: json.sha, text: json.text };
}
export async function putServerFile(path, text, sha, to = null) { return (await call('PUT', 'file', { path, text, sha }, to)).status !== 409; }

// After a move: what is here and didn't arrive (nothing, unless something went wrong).
export async function missingOnServer(collections) {
  const ids = await idsAt();
  return collections.reduce((n, c) => { const there = new Set(ids[c] || []); return n + state[c].filter((x) => !there.has(x.id)).length; }, 0);
}

// ---------- the open line ----------
let line = null; // {url, key, stop, wait, retry}
let onNews = () => {}; let soon = null; let newest = null;
export function startLive(fn) {
  onNews = fn;
  document.addEventListener('visibilitychange', refreshLive);
  window.addEventListener('online', refreshLive);
  refreshLive();
}
// Opens, closes or reopens it, as needed: only while the app is on screen.
export function refreshLive() {
  const want = serverOn() && document.visibilityState === 'visible' && navigator.onLine !== false ? linkTo() : null;
  if (line && (!want || line.url !== want.url || line.key !== want.key)) { clearTimeout(line.retry); line.stop.abort(); line = null; }
  if (!want || (line && !line.retry)) return;
  clearTimeout(line?.retry);
  listen({ ...want, wait: 1000 });
}
function news(rev) {
  newest = rev;
  clearTimeout(soon);
  // A moment later: what this device has just sent is announced too, and then there is nothing to fetch.
  soon = setTimeout(() => { if (serverOn() && newest !== serverPosition().cursor) onNews(); }, 250);
}
async function listen(me) {
  me.stop = new AbortController(); me.retry = null; line = me;
  let quiet = null;
  const alive = () => { clearTimeout(quiet); quiet = setTimeout(() => me.stop.abort(), 60_000); }; // it beats every 25 s
  try {
    alive();
    const res = await fetch(`${me.url}/api/live`, { cache: 'no-store', signal: me.stop.signal, headers: { Authorization: `Bearer ${me.key}` } });
    if (!res.ok || !res.body) throw new Error('live');
    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
    let text = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      alive(); me.wait = 1000;
      text += value;
      const rows = text.split('\n'); text = rows.pop();
      const last = rows.filter((l) => l.startsWith('data: ')).at(-1);
      if (last) news(Number(last.slice(6)));
    }
  } catch { /* opened again below; the sync every minute goes on regardless */ }
  clearTimeout(quiet);
  if (line !== me) return;
  me.wait = Math.min(me.wait * 2, 60_000);
  me.retry = setTimeout(() => { if (line === me) listen(me); }, me.wait);
}
