// neighbours.js (v62): Everyday on the same phone. Android keeps every app's data closed to the others, so each app leaves
// one small file open to the other (android/…/SharedProvider.java, SharedPlugin.java): the edits it hasn't got to the
// server yet. So what you tick here with no signal shows in Everyday at once, and the other way round. An edit keeps its
// name wherever it goes, so the server counts it once whoever brings it; everything else comes from the server.
// Ricette's half of Everyday's js/neighbours.js (v142).
//
// The file: {v: 1, data: {ricette: {who, edits: [{op, c, id, before, after}], server: {url, key}}}}.
// `who` is the SHA-256 of the key: edits only pass between apps that use the same data. `server` lets Everyday connect
// to Ricette's data without anything to type. Only an app signed with the certificate below can read the file.
import { linkTo, onChange, serverOn, takeWaiting, waitingEdits } from './store.js';

const EVERYDAY = { app: 'io.github.nannolo45.everyday', cert: '52362d87def45587890c6a1fe70ad935e4316128e06483485800494e6f7542f2' };
const door = () => (window.Capacitor?.isNativePlatform?.() && window.Capacitor.Plugins?.Shared) || null;
const sha = async (text) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))].map((b) => b.toString(16).padStart(2, '0')).join('');

let last = null; let timer = null;
function tellNeighbours() { if (door()) timer ||= setTimeout(publish, 150); }
async function publish() {
  timer = null;
  const p = door(); if (!p) return;
  const data = serverOn() ? { ricette: { who: await sha(linkTo().key), server: { ...linkTo() }, edits: waitingEdits() } } : {};
  const text = JSON.stringify({ v: 1, data });
  if (text === last) return;
  last = text;
  try { await p.publish({ data: text, allow: [EVERYDAY] }); } catch (e) { last = null; console.error(e); }
}

// What Everyday is still holding of Ricette's data. Never stops a sync: when it isn't here, or doesn't answer, it is skipped.
export async function readNeighbours() {
  const p = door(); if (!p || !serverOn()) return;
  try {
    const { data } = await Promise.race([p.read(EVERYDAY), new Promise((ok) => { setTimeout(() => ok({}), 3000); })]);
    const theirs = data ? JSON.parse(data) : null;
    const d = theirs?.v === 1 ? theirs.data?.ricette : null;
    if (!Array.isArray(d?.edits) || d.who !== await sha(linkTo().key)) return;
    await takeWaiting(d.edits);
  } catch (e) { console.error('Nothing read from Everyday', e); }
}

export function startNeighbours() {
  if (!door()) return;
  onChange(tellNeighbours);
  tellNeighbours();
}
