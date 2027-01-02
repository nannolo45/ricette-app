// connection.js (v62): moving this device's data to your own server, and back to GitHub. The page is syncSettings in app.js.
import { COLLECTIONS, CONTRACT, contractInData, forgetServer, kvKeys, linkTo, pendingCount, saveSettings, sendEverything, serverOn, state } from './store.js';
import { cleanUrl, idsAt, missingOnServer, refreshLive, tryServer } from './server.js';
import { copyBlobs, copyVapid, githubConfigured, pauseSync, queueMissingPhotos, readWholeRepo, resumeSync, syncNow } from './sync.js';

// Other tabs of this browser still have the old connection in memory: they start again.
const tabs = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('ricette-home');
if (tabs) tabs.onmessage = () => location.reload();

/**
 * Connects to the server and, when this device was on GitHub, brings everything over first: the photos (straight to the
 * server, they can take a while), then a last sync, then every data file. Until all of it has been read nothing changes
 * here; the switch itself is one step; and what goes up waits on this device until the server has it. The repository is
 * never changed by the move. `say(message, ...)` shows a text of i18n.js. Resolves to true when this device is on the server.
 */
export async function connectServer(address, typedKey, say) {
  const url = cleanUrl(address); const key = String(typedKey || '').trim() || state.settings.serverKey || '';
  if (!url || !key) { say('err_srvMissing'); return false; }
  const to = { url, key };
  say('srvTrying');
  try {
    const res = await tryServer(to);
    if (!res.ok) { say(`err_${res.error}`); return false; }
    if (!res.blobs) { say('err_srvOld'); return false; }
    const there = Object.keys(await idsAt(to));
    if (there.includes('tasks') || there.includes('routines')) { say('err_srvOther'); return false; } // Everyday's key, or Palestra's
    if (serverOn() && url === linkTo().url) await saveSettings({ serverKey: key }); // same server, a new key: nothing to move
    else {
      const fromGithub = !serverOn() && githubConfigured();
      if (fromGithub) {
        if (contractInData() > CONTRACT) { say('contractNewer'); return false; }
        say('srvReading');
        await readWholeRepo(); // a broken file stops the move here, before anything is written
        await copyBlobs(to, (n, all) => say('srvPhotos', n, all));
        await copyVapid(to);
        say('srvReading');
        if (!(await syncNow()).ok) { say('err_srvGithubFirst'); return false; }
      }
      await pauseSync();
      try {
        const more = fromGithub ? await readWholeRepo() : {};
        if (fromGithub) await copyBlobs(to); // what was added meanwhile
        await sendEverything({ url, key, moved: fromGithub, more });
      } finally { resumeSync(); }
      tabs?.postMessage('moved');
    }
    say('srvSending');
    const sent = await syncNow();
    refreshLive();
    if (!sent.ok) { say('srvLater'); return true; }
    say((await missingOnServer(COLLECTIONS)) ? 'err_srvMissingSome' : 'srvDone');
    return true;
  } catch (e) {
    console.error(e);
    say(serverOn() && linkTo().url === url ? 'srvLater' : 'err_srvMove');
    return serverOn();
  }
}

// Back to GitHub (or to this device only). Never with something still waiting for the server.
export async function leaveServer(loadPhotos) {
  const r = await syncNow();
  if (!r.ok || pendingCount()) return false;
  // the photos added since the move aren't in the repository yet
  if (githubConfigured() && (await kvKeys('img:images/')).length) {
    try { await loadPhotos(); await queueMissingPhotos(); } catch (e) { console.error(e); return false; }
  }
  await pauseSync();
  try {
    if (pendingCount()) return false;
    await forgetServer();
  } finally { resumeSync(); }
  tabs?.postMessage('moved');
  refreshLive();
  return true;
}
