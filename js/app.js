import {
  state, load, live, get, upsert, remove, uid, onChange, saveSettings, COLLECTIONS, CONTRACT, emptyCollections, pendingCount, serverOn, saveMeta, kvKeys, kvDel,
} from './store.js';
import { syncNow, isConfigured, isSyncing, testConnection, clearFileCache, githubConfigured, pauseSync, resumeSync } from './sync.js';
import { refreshLive, serverName, startLive } from './server.js';
import { connectServer, leaveServer } from './connection.js';
import { startNeighbours } from './neighbours.js';
import { askConfirm, toast } from './ui/dialogs.js';
import { emptyState } from './ui/empty.js';
import { esc, round, num, qtyText, fmtMin, kcalText, protText } from './ui/format.js';
import { setupRecipeView, viewRecipe, openRecipeMenu, openStageMenu } from './views/recipe.js';
import { setupEditView, viewEdit, afterEditRender, editClick, editInput, editKeydown, editFocusOut, editSorted, editIngredients, editIngText, editSteps, editStepPhotos, editTags, editMarkClean, editIsDirty, confirmLeaveEdit } from './views/edit.js';

const APP_VERSION = 'v62';
// v60: running as the Android app (Capacitor): the files are inside the APK, so no service worker; updates are new APKs.
const NATIVE = Boolean(window.Capacitor?.isNativePlatform?.());
// where the APKs are published (GitHub Releases of the public app repository)
const APK_RELEASES = 'https://api.github.com/repos/nannolo45/ricette-app/releases/latest';
import { stageOf, stagePlan, stageCounts } from './recipe-stage.js';
import { route, renderShell as renderShellFrame, setActiveTab, updateSyncBadge as shellSyncBadge, paint } from './shell.js';
import {
  parseIngredient, formatQty, scaleQty, convert, addQuantities, normalizeName, tidy,
  UNITS, stepFor, setDecimalSeparator,
} from './parse.js';
import { t, setLang, getLang, LANGS, unitLabel, unitOptionLabel, detectLang } from './i18n.js';
import { addPhoto, addScan, addUpload, hydrate, prefetchAll, coverOf, isRepoPhoto, clearPhotoCache } from './photos.js';
import { daysUntil, expiryState, todayStr } from './expiry.js';
import { getOrCreateVapidPublicKey } from './sync.js';
import { scanBarcode } from './scanner.js';
import { parseRecipeText, detectLang as textLang, groupLines, frontQty } from './recipe-text.js';
import { findDishImage } from './dish-image.js';
import { tagsOf, minutesOf, rankByPantry, pantryCoverage, findPantryItem, autoTags, AUTO_TAGS, COURSE_TAGS, isOriginTag, isBasic as isBasicName } from './recipe-tools.js';
import { originOf, flagOf, CONTINENTS, CONTINENT_ICON } from './geo.js';
import { planBookFix, booksOf } from './book-fix.js';
// shared with Everyday, copied unchanged: the list's views, search and departments
import { availableModes, currentMode, saveModeTarget, groupItems, itemMatches, addedOf, fold, DRAG_MODES, GROUPED_MODES, SHARED_MODES, byItemOrder, recipeGroupOf, filterItems, filterCount as listFilterCount } from './shoplist.js';
import { listHtml, rowsHtml, itemSheetHtml, shopChipsHtml, cartBarHtml, menuHtml } from './shoplist-ui.js';
import { DEPTS, DEPT_IDS, deptIcon, deptOf, NONFOOD } from './depts.js';
import { shopStatus } from './shop-status.js';
import { assignItems } from './shops.js';
import { categorize } from './categories.js';
import { lookupProduct } from './products.js';
import { isDragging, reorderSubset, byOrder } from './sortable.js';
import { nutritionOf, estimateNutrition } from './nutrition.js';
import { createKitchen, LEVELS, isLevel, levelOf, atHome, lowInfo, ingredientsOf, lowState, lowBuy, lowMode } from './kitchen.js';
import { sameFood, foodOf, foodFields, refood, setUserFoods, searchFoods, foodName, food as foodRec, allFoods, foodDept, simple as simpleName } from './foods.js';
import { keywordDept } from './depts.js';
import { recipeTimes, formatMinutes } from './times.js';
import { THEMES, ACCENTS, themeChoice, accentChoice, applyTheme } from './theme.js';
import { photoCandidates, creditFor, testKey, mealdbSearch, rankOnline, searchTerms } from './online.js';

const $ = (sel, root = document) => root.querySelector(sel);

const view = $('#view');
const modal = $('#modal');
const ui = { servings: {}, search: '', prefillUrl: '', connMsg: '', edit: null };

// v58.2: the phone keyboard covered the bottom sheets (Firefox on Android keeps the page full height under it).
// --kb is how much of the page the keyboard hides; sheets sit on top of it. 0 where the browser shrinks the page itself.
(function keyboardInset() {
  const vv = window.visualViewport;
  if (!vv) return;
  const root = document.documentElement;
  const update = () => {
    const kb = Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop));
    root.style.setProperty('--kb', `${kb > 40 ? kb : 0}px`);
  };
  vv.addEventListener('resize', update);
  vv.addEventListener('scroll', update);
  update();
})();

// Preferences shared by all devices (data/prefs.json): one record per setting.
function pref(id, fallback) { const p = get('prefs', id); return p && p.value !== undefined ? p.value : fallback; }
function setPref(id, value) { upsert('prefs', { id, value }, { silent: true }); }

// "People" chosen for every recipe at once in the Recipes view (0 = as each recipe says).
function globalPeople() { const n = Number(pref('people', 0)); return Number.isFinite(n) && n > 0 ? Math.round(n) : 0; }
function servingsFor(r) { return ui.servings[r.id] || globalPeople() || r.servings || 4; }

// <img> for a cover: repo photos are loaded from IndexedDB/GitHub, web images directly.
function photoTag(src, { fallback = '', cls = '' } = {}) {
  if (!src) return '';
  if (isRepoPhoto(src)) {
    return `<img class="${cls}" data-photo="${esc(src)}" ${fallback ? `data-fallback="${esc(fallback)}"` : ''} alt="">`;
  }
  return `<img class="${cls}" src="${esc(src)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">`;
}

// ---------- helpers ----------


const kitchen = createKitchen({ live, get, upsert, remove, uid, all: (c) => state[c] });
// the user's own foods and corrections (data/foods.json) take part in every match
function refreshUserFoods() { setUserFoods(live('foods')); }
// one stored ingredient line → parsed. v58.1: the amount may come after the name, as on many Italian sites
// ("Biscotti secchi 200 g"): it was left in the name, with no amount to scale. The line keeps its own text.
function parseLine(raw) {
  return { ...parseIngredient(frontQty(raw, { ocr: false })), raw: String(raw).trim() };
}
// ingredient lines [{ raw, group? }] → parsed ingredients, keeping the group (v41)
function parseIngs(list) {
  return (list || []).map((i) => {
    const raw = typeof i === 'string' ? i : i?.raw || '';
    return { ...parseLine(raw), ...(i && i.group ? { group: i.group } : {}) };
  });
}
// food ids for a recipe's ingredients (v40): resolved from the name, a person's choice kept
function withFoods(ingredients, prev = []) {
  const pinned = new Map(prev.filter((i) => i && i.foodPinned).map((i) => [simpleName(i.name), i]));
  return ingredients.map((i) => {
    const { food: _f, foodPinned: _p, ...rest } = i;
    return { ...rest, ...foodFields(i.name, pinned.get(simpleName(i.name))) };
  });
}

// A pantry item can carry several barcodes (e.g. two brands of milk).
function codesOf(p) { return [...new Set([...(p.barcodes || []), ...(p.barcode ? [p.barcode] : [])])]; }
function hasCode(p, code) { return codesOf(p).includes(code); }
function withCode(p, code) { const codes = [...new Set([...codesOf(p), code])]; return { barcode: codes[0], barcodes: codes }; }
function pantryByCode(code) { return live('pantry').find((p) => hasCode(p, code)); }

const findPantry = (nameOrItem) => kitchen.findPantry(nameOrItem);

// Delete one record now, with "Undo" in the toast instead of asking first.
function undoableRemove(collection, id, after = () => {}) {
  const rec = get(collection, id);
  if (!rec) return;
  const snap = { ...rec };
  remove(collection, id);
  after();
  changed();
  toast(t('deletedName', snap.name || snap.title || ''), { undo: () => { upsert(collection, snap); after(); changed(); } });
}

// ---------- folders ----------

const byTitle = (a, b) => (a.name || a.title || '').localeCompare(b.name || b.title || '', undefined, { sensitivity: 'base' });

function folderOf(id) { return id ? get('folders', id) : null; }

function currentFolderId() {
  const r = route();
  return r.name === 'folder' && folderOf(r.id) ? r.id : null;
}

// Where new recipes go: the Import tab has its own folder choice, elsewhere the folder being viewed.
function targetFolderId() {
  // from the "+" sheet (and the photo/book windows opened from it): its "Save in"
  if (route().name === 'import' || ui.addFlow || ui.ctxAdd) return folderOf(state.settings.importFolder) ? state.settings.importFolder : null;
  return currentFolderId();
}

function childFolders(parentId) {
  return live('folders').filter((f) => (f.parentId || null) === (parentId || null)).sort(byTitle);
}

function folderPath(id) {
  const path = [];
  const seen = new Set();
  let f = folderOf(id);
  while (f && !seen.has(f.id)) { seen.add(f.id); path.unshift(f); f = folderOf(f.parentId); }
  return path;
}

function descendantIds(id) {
  const out = new Set([id]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const f of live('folders')) if (f.parentId && out.has(f.parentId) && !out.has(f.id)) { out.add(f.id); grew = true; }
  }
  return out;
}

function recipeFolderId(r) { return r.folderId && folderOf(r.folderId) ? r.folderId : null; }

function countIn(folderId) {
  const ids = descendantIds(folderId);
  return live('recipes').filter((r) => ids.has(recipeFolderId(r))).length;
}

// <option>s for every folder, indented by depth.
function folderOptions(selected, exclude = new Set()) {
  const out = [`<option value="">${esc(t('noFolder'))}</option>`];
  const walk = (parentId, depth) => {
    for (const f of childFolders(parentId)) {
      if (exclude.has(f.id)) continue;
      out.push(`<option value="${esc(f.id)}" ${f.id === selected ? 'selected' : ''}>${'\u00a0\u00a0'.repeat(depth)}${depth ? '└ ' : ''}${esc(f.name)}</option>`);
      walk(f.id, depth + 1);
    }
  };
  walk(null, 0);
  return out.join('');
}

function folderHref(id) { return id ? `#/folder/${encodeURIComponent(id)}` : '#/recipes'; }

// ---------- shopping / pantry logic ----------

function addToShopping(item, source) { return kitchen.addToShopping(item, source); }
function remindDefault() {
  const d = num(state.settings.remindDays);
  return d == null ? 3 : d;
}

function expiringItems() {
  return live('pantry')
    .map((p) => ({ p, st: expiryState(p, remindDefault()), d: daysUntil(p.expires) }))
    .filter((x) => x.st === 'soon' || x.st === 'expired')
    .sort((a, b) => a.d - b.d);
}

function expiryText(d) {
  if (d < 0) return t('expiredAgo', -d);
  if (d === 0) return t('expiresToday');
  if (d === 1) return t('expiresTomorrow');
  return t('expiresIn', d);
}

function shortDate(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(getLang(), { day: 'numeric', month: 'short' });
}

function updatePantryBadge() {
  const list = expiringItems();
  const n = list.length;
  const a = document.querySelector('nav.tabs a[data-tab=pantry]');
  if (!a) return;
  let b = a.querySelector('.count');
  if (!n) { b?.remove(); return; }
  if (!b) { b = document.createElement('span'); b.className = 'count'; a.querySelector('.ico').append(b); }
  b.textContent = n;
  // v54.1: red when something has already expired, the accent while things are only about to
  const gone = list.some((x) => x.st === 'expired');
  b.classList.toggle('bad', gone);
  a.title = gone ? t('badgeExpired', list.filter((x) => x.st === 'expired').length) : t('badgeSoon', n);
}

// v55: when something runs out. Shared pref `lowAction` (ask | auto | off, missing = ask), also read by Everyday.
// `lowSnap` remembers each product's state at the last check, so only a change made here, on this device,
// prompts: what arrives with a sync only shows in the card at the top of Dispensa.
const lowSnap = new Map();
let lowSnapReady = false;
const LOW_RANK = { low: 1, out: 2 };
function lowNow() { return lowMode(pref('lowAction')); }
function takeLowSnap() {
  lowSnapReady = true;
  const old = new Map(lowSnap); lowSnap.clear();
  for (const p of live('pantry')) {
    const was = old.get(p.id); const st = lowState(p); const qty = num(p.qty) || 0;
    // the most there was since it last ran out: what "one pack like the one you had" means for products with no threshold
    const peak = st === 'out' ? (was?.peak ?? null) : Math.max(was && was.st !== 'out' ? was.peak || 0 : 0, qty);
    lowSnap.set(p.id, { st, qty, peak });
  }
}
function ensureLowItems({ quiet = false } = {}) {
  const mode = lowNow();
  // products that just ran out (or ran lower) because of a change on this device
  const fresh = quiet || !lowSnapReady ? [] : live('pantry').filter((p) => {
    const st = lowState(p); const was = lowSnap.get(p.id);
    return st && (!was || !was.st || LOW_RANK[st] > LOW_RANK[was.st]) && !p.lowSkip && !kitchen.onList(p);
  }).map((p) => { const w = lowSnap.get(p.id); return { id: p.id, prev: w ? Math.max(w.peak || 0, w.qty || 0) || null : null }; });
  if (mode === 'auto') for (const f of fresh) kitchen.addLowItem(get('pantry', f.id), lowBuy(get('pantry', f.id), f.prev));
  kitchen.ensureLowItems({ mode });
  // v50: an item back on the list because the product runs low comes with the product's shops (unless it has its own)
  for (const it of live('shopping')) {
    if (!it.auto || !String(it.id).startsWith('low_') || (it.shops || []).length) continue;
    const p = get('pantry', it.pantryId || it.id.slice(4));
    if (p && Array.isArray(p.shops) && p.shops.length) upsert('shopping', { ...it, shops: [...p.shops] }, { silent: true });
  }
  if (fresh.length && mode === 'auto') {
    const ids = fresh.map((f) => f.id);
    const one = ids.length === 1 ? get('pantry', ids[0]) : null;
    const it = one && get('shopping', `low_${one.id}`);
    setTimeout(() => toast(one ? t('lowAddedOne', one.name, it && it.qty != null ? qtyText(it.qty, it.unit) : '') : t('lowAddedN', ids.length), {
      undo: () => { for (const id of ids) { const cur = get('shopping', `low_${id}`); if (cur && !cur.checked) remove('shopping', cur.id); const q = get('pantry', id); if (q) kitchen.skipLow(q); } changed(); },
    }), 0);
  }
  if (mode === 'ask' && (fresh.length || ui.lowPrompt)) openLowPrompt(fresh);
  else if (mode !== 'ask' && ui.lowPrompt) closeLowPrompt();
  takeLowSnap();
}

// ---------- v55: "finished: on the list?" ----------
// One prompt above the tab bar (not a dialog: the pantry stays usable). One product: its amount can be changed;
// several (after cooking): one button for all. "No, grazie" = lowSkip on the product until it is back in stock.
function openLowPrompt(fresh) {
  const prev = ui.lowPrompt && ui.lowPrompt.items.filter((x) => !fresh.some((f) => f.id === x.id)) || [];
  const items = [...prev, ...fresh].filter((x) => { const p = get('pantry', x.id); return p && lowState(p) && !p.lowSkip && !kitchen.onList(p); });
  if (!items.length) { closeLowPrompt(); return; }
  const one = items.length === 1 ? get('pantry', items[0].id) : null;
  const keep = one && ui.lowPrompt && ui.lowPrompt.items.length === 1 && ui.lowPrompt.items[0].id === one.id && !fresh.length;
  ui.lowPrompt = { items, qty: keep ? ui.lowPrompt.qty : one && !isLevel(one) ? lowBuy(one, items[0].prev) : null, auto: Boolean(ui.lowPrompt?.auto), route: route().name };
  drawLowPrompt();
}
function closeLowPrompt() { ui.lowPrompt = null; document.getElementById('low-prompt')?.remove(); document.body.classList.remove('has-low-prompt'); }
function drawLowPrompt() {
  const L = ui.lowPrompt;
  if (!L) return;
  const ps = L.items.map((x) => get('pantry', x.id)).filter(Boolean);
  if (!ps.length) { closeLowPrompt(); return; }
  const one = ps.length === 1 ? ps[0] : null;
  const out = ps.every((p) => lowState(p) === 'out');
  const title = one ? t(lowState(one) === 'out' ? 'lowTitleOut' : 'lowTitleLow', one.name) : t(out ? 'lowTitleOutN' : 'lowTitleN', ps.length);
  const sub = one ? (!isLevel(one) && num(one.min) != null ? t('lowSubMin', qtyText(num(one.qty) || 0, one.unit) || '0', qtyText(num(one.min), one.unit)) : t('lowSubAsk'))
    : ps.map((p) => p.name).join(', ');
  const qtyRow = one && !isLevel(one) ? `<div class="lp-qty"><span>${esc(t('lowToBuy'))}</span>
      <button type="button" class="round" data-lp="dec" aria-label="−">−</button><b>${esc(qtyText(L.qty, one.unit) || '0')}</b><button type="button" class="round" data-lp="inc" aria-label="+">+</button></div>` : '';
  let el = document.getElementById('low-prompt');
  if (!el) {
    el = document.createElement('div'); el.id = 'low-prompt'; el.className = 'low-prompt'; el.setAttribute('role', 'region');
    document.body.append(el);
    el.addEventListener('click', onLowPromptClick);
    el.addEventListener('change', (e) => { if (e.target.name === 'lp-auto') ui.lowPrompt.auto = e.target.checked; });
  }
  el.setAttribute('aria-label', title);
  el.innerHTML = `<div class="lp-head"><span class="lp-dot ${out ? 'bad' : 'warn'}" aria-hidden="true"></span><span class="lp-text"><strong>${esc(title)}</strong><small>${esc(sub)}</small></span>
      <button type="button" class="icon-btn" data-lp="later" aria-label="${esc(t('close'))}">✕</button></div>
    ${qtyRow}
    <div class="lp-actions"><button type="button" class="btn primary" data-lp="add">🛒 ${esc(one ? (isLevel(one) ? t('lowAdd') : t('lowAddQty', qtyText(L.qty, one.unit))) : t('lowAddAll', ps.length))}</button>
      <button type="button" class="btn" data-lp="no">${esc(t('noThanks'))}</button></div>
    <label class="lp-auto"><input type="checkbox" name="lp-auto" ${L.auto ? 'checked' : ''}> ${esc(t('lowAutoNext'))}</label>`;
  document.body.classList.add('has-low-prompt');
}
function onLowPromptClick(e) {
  const b = e.target.closest('[data-lp]');
  const L = ui.lowPrompt;
  if (!b || !L) return;
  const ps = L.items.map((x) => get('pantry', x.id)).filter(Boolean);
  const one = ps.length === 1 ? ps[0] : null;
  const step = one && !isLevel(one) ? (num(one.packQty) || stepFor(one.unit)) : 1;
  switch (b.dataset.lp) {
    case 'dec': L.qty = Math.max(step, round((L.qty || 0) - step)); drawLowPrompt(); return;
    case 'inc': L.qty = round((L.qty || 0) + step); drawLowPrompt(); return;
    case 'later': closeLowPrompt(); render(); return;
    case 'no': for (const p of ps) kitchen.skipLow(p); closeLowPrompt(); changed(); return;
    case 'add': {
      for (const p of ps) kitchen.addLowItem(p, one && !isLevel(one) ? L.qty : lowBuy(p, L.items.find((x) => x.id === p.id)?.prev));
      ensureLowItems({ quiet: true });
      if (L.auto) setPref('lowAction', 'auto');
      closeLowPrompt(); changed();
      const it = one && get('shopping', `low_${one.id}`);
      toast(one ? t('lowAddedOne', one.name, it && it.qty != null ? qtyText(it.qty, it.unit) : '') : t('lowAddedN', ps.length), {
        undo: () => { for (const p of ps) { const cur = get('shopping', `low_${p.id}`); if (cur && !cur.checked) remove('shopping', cur.id); } changed(); },
      });
    }
  }
}
// Card at the top of Dispensa: finished things that are on no list (from a sync, Everyday, or a prompt closed with ✕).
function lowCard() {
  if (lowNow() !== 'ask') return '';
  const shown = new Set((ui.lowPrompt?.items || []).map((x) => x.id));
  const ps = kitchen.pendingLow().filter((p) => !shown.has(p.id));
  if (!ps.length) return '';
  const text = ps.length === 1 ? t(lowState(ps[0]) === 'out' ? 'lowCardOne' : 'lowCardOneLow', ps[0].name) : t('lowCardN', ps.length);
  return `<div class="card low-card"><span aria-hidden="true">🛒</span><p>${esc(text)}${ps.length > 1 ? `<small>${esc(ps.map((p) => p.name).join(', '))}</small>` : ''}</p>
    <button type="button" class="btn primary small" data-action="low-add-all">${esc(t('lowCardAdd'))}</button>
    <button type="button" class="icon-btn" data-action="low-skip-all" aria-label="${esc(t('noThanks'))}" title="${esc(t('noThanks'))}">✕</button></div>`;
}
function lowSkipped() { return live('pantry').filter((p) => p.lowSkip && lowState(p)); }
function lowSettings() {
  const m = lowNow();
  const skipped = lowSkipped();
  return `<p class="hint">${esc(t('lowSetHint'))}</p>
  <form class="set-radio" id="low-form">${LOW_MODES_UI.map((k) => `<label class="set-radio-row"><input type="radio" name="lowAction" value="${k}" ${k === m ? 'checked' : ''}><span><strong>${esc(t(`lowMode_${k}`))}</strong><small>${esc(t(`lowModeSub_${k}`))}</small></span></label>`).join('')}</form>
  <h2 class="ps-h">${esc(t('lowAmountH'))}</h2>
  <p class="hint">${esc(t('lowAmountText'))}</p>
  ${skipped.length && m === 'ask' ? `<h2 class="ps-h">${esc(t('lowSkippedH'))}</h2>
  <ul class="list low-skipped">${skipped.map((p) => `<li><span class="name">${esc(p.name)} <small>${esc(isLevel(p) ? t(`level_${levelOf(p)}`) : qtyText(num(p.qty) || 0, p.unit) || '0')}</small></span><button type="button" class="btn small" data-action="low-unskip" data-id="${esc(p.id)}">${esc(t('lowPutOnList'))}</button></li>`).join('')}</ul>
  <p class="hint small">${esc(t('lowSkippedHint'))}</p>` : ''}`;
}
const LOW_MODES_UI = ['ask', 'auto', 'off'];

function setChecked(id, checked) {
  const it = get('shopping', id);
  if (!it) return;
  let stocked = it.stocked || null;
  // (older versions added to the pantry on check; undo that if unchecked)
  if (!checked && stocked) {
    const p = get('pantry', stocked.pantryId);
    if (p) upsert('pantry', { ...p, qty: Math.max(0, round((num(p.qty) || 0) - stocked.amount)) }, { silent: true });
    stocked = null;
  }
  upsert('shopping', { ...it, checked, stocked }, { silent: true });
  ensureLowItems();
  changed();
}

const planForRecipe = (r, n, usePantry) => kitchen.planForRecipe(r, n, usePantry);

function cook(r, n) {
  upsert('recipes', { ...r, cookedCount: (r.cookedCount || 0) + 1, lastCooked: Date.now() }, { silent: true });
  const count = kitchen.usePantryFor(r, n);
  ensureLowItems();
  changed();
  toast(t('pantryUpdated', count));
}

// After a sync: parse freshly imported recipes, tidy the import queue.
function postSync() {
  refreshUserFoods();
  migrateStages();
  // the data contract with Everyday: Ricette sets the marker (Everyday only reads it)
  if (!pref('contract') && !state.meta.contractNewer) { setPref('contract', CONTRACT); changed(); }
  let imported = 0;
  for (const r of live('recipes')) {
    if (r.parsed === false) {
      const q = state.queue.find((x) => x.recipeId === r.id || `r_${x.id}` === r.id);
      upsert('recipes', {
        ...r, parsed: true, folderId: r.folderId || q?.folderId || null,
        ingredients: withFoods(parseIngs(r.ingredients)),
      }, { silent: true });
      imported++;
    }
  }
  for (const q of live('queue')) {
    if (q.status === 'done' && !['book', 'search', 'receipt'].includes(q.type) && Date.now() - (q.updatedAt || 0) > 60_000) remove('queue', q.id);
    if (q.type === 'image' && q.status === 'error' && Date.now() - (q.updatedAt || 0) > 86_400_000) remove('queue', q.id);
  }
  // pictures for recipes that have none: the GitHub job looks for them, a batch at a time
  if (pref('autoPhotos', true) !== false && isConfigured()
    && live('recipes').some((r) => !(r.photos || []).length && !r.image && !r.photoTried)
    && !live('queue').some((q) => q.type === 'autophoto' && q.status === 'pending')) {
    upsert('queue', { id: `ap${uid().slice(0, 8)}`, type: 'autophoto', status: 'pending', addedAt: Date.now() }, { silent: true });
  }
  ensureLowItems({ quiet: true });
  backfillFoods();
  if (imported) toast(t('importedN', imported));
  prefetchAll();
  if (live('pantry').some((p) => p.lookupPending)) resolvePendingProducts();
}

// v40: store food ids on records that don't have one yet, a batch at a time after each sync. Only records not
// changed since that sync are touched, so a newer edit from another device (or Everyday) is never overwritten by
// a stale copy. Once: a department stored by the old "save it at creation" workaround is cleared when it equals the
// old keyword guess and the dictionary now says something else (a department a person chose differs from the guess).
// v41: recipes stored from stored data. Older imports kept a sub-heading as a suffix on each line
// ("200 g zucchero (per la crema)"): a suffix shared by two or more lines becomes their `group`.
// Lines stored as text only get parsed; ingredients that resolve get their food id. null = nothing to change.
const GROUP_SUFFIX = /\s\(((?:per|für|for)\s[^()]{1,40})\)\s*$/i;
function normalizeIngredients(ings) {
  const count = new Map();
  for (const i of ings) { const m = !i?.group && String(i?.raw || '').match(GROUP_SUFFIX); if (m) count.set(m[1].toLowerCase(), (count.get(m[1].toLowerCase()) || 0) + 1); }
  let changed = false;
  const out = ings.map((i) => {
    if (!i) return i;
    let x = i;
    const m = !x.group && String(x.raw || '').match(GROUP_SUFFIX);
    if (m && count.get(m[1].toLowerCase()) >= 2) {
      const raw = x.raw.replace(GROUP_SUFFIX, '').trim();
      const keep = { ...(x.food ? { food: x.food } : {}), ...(x.foodPinned ? { foodPinned: true } : {}) };
      x = { ...parseIngredient(raw), ...keep, group: m[1].charAt(0).toUpperCase() + m[1].slice(1) };
    } else if (x.name == null) {
      x = { ...x, ...parseLine(x.raw || '') };
    } else if (x.qty == null && !x.unit && x.raw) {
      // v58.1: saved before the amount after the name was read ("Biscotti secchi 200 g" with no amount)
      const p = parseLine(x.raw);
      if (p.qty != null) {
        const { food: _f, foodPinned: _p, ...rest } = x;
        x = { ...rest, ...p, ...(x.foodPinned ? { food: x.food, foodPinned: true } : {}) };
      }
    }
    if (x.name && !x.food && !x.foodPinned) { const f = foodFields(x.name); if (f.food) x = { ...x, ...f }; }
    if (x !== i) changed = true;
    return x;
  });
  return changed ? out : null;
}
const BACKFILL_BATCH = 50;
// v58.3: "funghi shiitake secchi" was stored as fresh shiitake (Frutta e verdura); the dictionary now knows it as
// dried mushrooms. Once: records still holding one of these ids get their food again from their name, unless a
// person pinned it. Records changed since the sync wait for a later one; the pref is set when none is left.
const REFOOD_ONCE = { key: 'refoodV58_3', ids: ['shiitake'] };
function refoodOnce() {
  if (pref(REFOOD_ONCE.key)) return 0;
  const since = state.meta.lastSync || 0;
  const stale = (x) => x && x.food && !x.foodPinned && REFOOD_ONCE.ids.includes(x.food) && x.name && foodOf(x.name) && foodOf(x.name) !== x.food;
  let n = 0; let waiting = 0;
  for (const c of ['shopping', 'pantry']) {
    for (const r of live(c)) {
      if (!stale(r)) continue;
      if ((r.updatedAt || 0) > since) { waiting++; continue; }
      upsert(c, { ...r, food: foodOf(r.name) }, { silent: true });
      n++;
    }
  }
  for (const r of live('recipes')) {
    if (!(r.ingredients || []).some(stale)) continue;
    if ((r.updatedAt || 0) > since) { waiting++; continue; }
    upsert('recipes', { ...r, ingredients: r.ingredients.map((i) => (stale(i) ? { ...i, food: foodOf(i.name) } : i)) }, { silent: true });
    n++;
  }
  if (!waiting) { setPref(REFOOD_ONCE.key, Date.now()); n++; }
  return n;
}
function backfillFoods() {
  const since = state.meta.lastSync || 0;
  if (!since || state.meta.contractNewer) return;
  const unchanged = (r) => (r.updatedAt || 0) <= since;
  const open = (i) => i && i.name && !i.food && !i.foodPinned;
  let n = 0;
  // first, so the food backfill below doesn't make these records look newer than the sync
  if (!pref('catCleanV1')) {
    for (const r of live('shopping')) {
      if (!r.cat || !unchanged(r)) continue;
      const d = foodDept(r);
      if (d && d !== r.cat && r.cat === keywordDept(r.name)) {
        const { cat: _c, ...rest } = r;
        upsert('shopping', rest, { silent: true });
        n++;
      }
    }
    setPref('catCleanV1', Date.now());
    n++;
  }
  n += refoodOnce();
  for (const c of ['shopping', 'pantry']) {
    let k = 0;
    for (const r of live(c)) {
      if (k >= BACKFILL_BATCH) break;
      if (!open(r) || !unchanged(r)) continue;
      const f = foodFields(r.name);
      if (!f.food) continue;
      upsert(c, { ...r, ...f }, { silent: true });
      k++; n++;
    }
  }
  let k = 0;
  for (const r of live('recipes')) {
    if (k >= BACKFILL_BATCH) break;
    if (!unchanged(r)) continue;
    const next = normalizeIngredients(r.ingredients || []);
    if (!next) continue;
    upsert('recipes', { ...r, ingredients: next }, { silent: true });
    k++; n++;
  }
  if (n) changed();
}

// ---------- sync scheduling ----------

let syncTimer = null;
function changed() {
  render();
  clearTimeout(syncTimer);
  syncTimer = setTimeout(runSync, serverOn() ? 400 : 1500);
}

// v60: changes made offline wait on the device and go up on their own: right away when the connection comes back
// (the 'online' event), when the app is opened again, and meanwhile now and then (15 s, 30 s, 1 min … up to 4 min).
// Other errors (token, permissions) wait for the next change or tap instead of retrying in a loop.
let syncRetry = 0;
async function runSync() {
  if (!isConfigured()) { updateSyncBadge(); return; }
  updateSyncBadge(true);
  const res = await syncNow();
  // (v62) until the data has arrived once, nothing is written by the app itself: it could take the place of the real one
  if (!res?.skipped && state.meta.lastSync) postSync();
  updateSyncBadge();
  clearTimeout(syncTimer);
  if (res?.ok) {
    syncRetry = 0;
    if (state.meta.dirty) syncTimer = setTimeout(runSync, 1500);
  } else if (state.meta.dirty && (res?.offline || ['network', 'srv'].includes(res?.error))) {
    syncRetry = Math.min(syncRetry + 1, 5);
    syncTimer = setTimeout(runSync, 15_000 * 2 ** (syncRetry - 1));
  }
}

function updateSyncBadge(syncing = isSyncing()) { shellSyncBadge(syncing); }

// ---------- views ----------

// queue entries the user put there (links, photos, books) — not the app's own jobs
const USER_QUEUE = (q) => !['search', 'image', 'autophoto', 'receipt'].includes(q.type);

function viewRecipes() {
  const folderId = currentFolderId();
  const path = folderPath(folderId);
  const seg = recipeSeg();
  const queue = importQueue();
  const active = queue.filter((q) => q.status !== 'done');
  const counts = stageCounts(live('recipes'), stagesMigrated());
  const showQueue = !folderId && seg === 'try' && queue.length && !withPantry();
  return `
  ${!folderId ? `<div class="seg" role="tablist" aria-label="${esc(t('recipesPart'))}">${SEGS.map((k) => `<button type="button" role="tab" class="seg-btn ${k === seg ? 'on' : ''}" aria-selected="${k === seg}" data-action="seg" data-value="${k}">${esc(t(`seg_${k}`))}${k === 'all' ? '' : ` <small>${counts[k]}</small>`}</button>`).join('')}</div>` : ''}
  ${active.length && !showQueue ? importNote(active) : ''}
  <div class="search-row">
    <div class="searchbar">
      <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>
      <input type="search" id="search" placeholder="${esc(t('search'))}" value="${esc(ui.search)}" aria-label="${esc(t('search'))}">
    </div>
    ${filterButton()}
  </div>
  ${filtersClosedLine()}
  ${isWide() ? '' : filterPanel()}
  ${withPantry() ? pantryBar() : ''}
  ${!withPantry() && (folderId || seg === 'all') ? `<div class="folder-bar">
    <div class="crumbs">
      <a href="#/recipes">${esc(t('allRecipes'))}</a>
      ${path.map((f) => `<span>›</span><a href="${folderHref(f.id)}">${esc(f.name)}</a>`).join('')}
    </div>
    <div class="folder-actions">
      ${folderId ? `<button class="btn small ghost" data-action="folder-edit" data-id="${esc(folderId)}">✎ ${esc(t('edit'))}</button>
      <button class="btn small ghost danger" data-action="folder-delete" data-id="${esc(folderId)}">🗑 ${esc(t('delete'))}</button>` : ''}
      <button class="btn small" data-action="folder-new">+ ${esc(t('folder'))}</button>
    </div>
  </div>` : ''}
  ${folderId ? bookFixBanner(folderId) : ''}
  ${showQueue ? `<div class="import-queue">${!isConfigured() ? `<p class="hint">${esc(t('importNeedsGithub'))}</p>` : ''}${queue.map(queueItem).join('')}</div>` : ''}
  <div id="cards">${cardsHtml()}</div>
  ${isWide() ? '' : fabHtml('open-add', '', t('addRecipe'))}`;
}

// what the person asked to import (links, photos, books), newest first; finished books stay until dismissed
function importQueue() {
  return live('queue').filter((q) => USER_QUEUE(q) && (q.status !== 'done' || q.type === 'book')).sort((a, b) => (b.addedAt || 0) - (a.addedAt || 0));
}

// one line about imports in progress, outside "To try" (where the whole list is)
function importNote(active) {
  const book = active.find((q) => q.type === 'book' && q.progress?.pages);
  const pct = book ? Math.min(100, Math.round((book.progress.page / book.progress.pages) * 100)) : 0;
  return `<button type="button" class="import-note" data-action="seg" data-value="try">
    <span class="in-ico" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M12 3v11M7.5 9.5 12 14l4.5-4.5M5 20h14"/></svg></span>
    <span class="in-body"><strong>${esc(t('importsWaiting', active.length))}</strong>
      ${book ? `<small>${esc(book.bookTitle || book.book || '')} · ${esc(t('bookProgress', book.progress.page, book.progress.pages))}</small><span class="in-bar"><span style="width:${pct}%"></span></span>` : ''}</span>
  </button>`;
}

// v47: "Filtri" opens a panel right under the search, as in Everyday: sorting and view, the quick switches,
// then sections that open in place, one at a time. Closed, only what's in use stays visible, as removable chips.
const SORT_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 4v16M3 16l4 4 4-4M17 20V4M13 8l4-4 4 4"/></svg>';
const FILTER_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12"/><circle cx="16" cy="6" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="18" r="2"/></svg>';
function filtersOpen() { return isWide() || Boolean(ui.filtersOpen); }
function filterButton() {
  if (isWide()) return '';
  const n = filterCount() + (withPantry() ? 1 : 0);
  const open = filtersOpen();
  return `<button type="button" class="f-toggle ${open ? 'open' : ''}" data-action="filters-toggle" aria-expanded="${open}" aria-controls="fpanel">${FILTER_SVG}<span>${esc(t('filtersTitle'))}</span>${n ? `<span class="f-count">${n}</span>` : ''}</button>`;
}
// every filter in use, as {label, kind, value}: the closed panel shows them as ✕ chips
function activeFilters() {
  const f = filters();
  const src = { web: t('srcWeb'), book: t('srcBook'), note: t('srcNote') };
  return [
    f.maxTime && { label: `≤ ${f.maxTime} min`, kind: 'maxTime' },
    ...f.tags.map((tg) => ({ label: tagLabel(tg), kind: 'tag', value: tg })),
    f.maxActive && { label: `🔪 ≤ ${f.maxActive} min`, kind: 'maxActive' },
    f.maxKcal && { label: `≤ ${f.maxKcal} kcal`, kind: 'maxKcal' },
    f.minProt && { label: `≥ ${f.minProt} g`, kind: 'minProt' },
    f.source && { label: src[f.source], kind: 'source' },
    f.ready && { label: t(f.ready === 'all' ? 'readyNow' : 'missingAtMost2'), kind: 'ready' },
    f.archived && { label: t('archivedOnly'), kind: 'archived' },
  ].filter(Boolean);
}
function filtersClosedLine() {
  if (filtersOpen()) return '';
  const chips = activeFilters();
  // with Con la dispensa on, the list is ranked by what's at home: no sort line (its bar is below)
  const sortShown = !withPantry() && (chips.length || sortKey() !== 'new');
  if (!chips.length && !sortShown) return '';
  return `<div class="active-chips f-closed">${chips.map((c) => `<button type="button" class="chip on x" data-action="f-x" data-kind="${c.kind}" data-value="${esc(c.value || '')}" aria-label="${esc(t('removeFilter', c.label))}">${esc(c.label)} ✕</button>`).join('')}${sortShown ? `<button type="button" class="f-sortline" data-action="filters-toggle">${SORT_SVG}<span>${esc(sortLabel())}</span></button>` : ''}</div>`;
}

// Sorting (v46): "Al contrario" replaces the old pairs (newest/oldest, A–Z/Z–A). v47: it opens inside the panel.
const SORT_BASES = ['new', 'az', 'quick', 'active', 'fewest', 'cooked', 'recent', 'kcal', 'protein'];
function sortBase() { const k = sortKey(); return k === 'old' ? 'new' : k === 'za' ? 'az' : k; }
function sortReversed() { const k = sortKey(); return k === 'old' || k === 'za' || (!['new', 'az'].includes(k) && Boolean(state.settings.sortRev)); }
function sortLabel() {
  const k = sortKey();
  if (k === 'old' || k === 'za') return t(`sort_${k}`);
  return sortReversed() ? `${t(`sortBase_${k}`)} · ${t('sortReversedShort')}` : t(`sortBase_${k}`);
}
function setSort(base, rev) {
  if (base === 'new') return saveSettings({ sort: rev ? 'old' : 'new', sortRev: false });
  if (base === 'az') return saveSettings({ sort: rev ? 'za' : 'az', sortRev: false });
  return saveSettings({ sort: base, sortRev: Boolean(rev) });
}
function sortBox() {
  const base = sortBase(); const rev = sortReversed();
  return `<div class="sort-box">
    <div class="sort-list" role="radiogroup" aria-label="${esc(t('sortBy'))}">${SORT_BASES.map((k) => `<button type="button" class="sort-opt ${k === base ? 'on' : ''}" role="radio" aria-checked="${k === base}" data-action="sort-pick" data-value="${k}"><span class="dot" aria-hidden="true"></span><span>${esc(t(`sortBase_${k}`))}</span></button>`).join('')}</div>
    <button type="button" class="sort-rev ${rev ? 'on' : ''}" role="switch" aria-checked="${rev}" data-action="sort-rev"><span>${esc(t('sortReversed'))}</span><small>${esc(t(`sortRevHint_${base}`))}</small><span class="sw-btn ${rev ? 'on' : ''}" aria-hidden="true"><span></span></span></button>
  </div>`;
}

// ---------- sheets (v33): panels that slide up from the bottom; the view's own handlers work inside ----------

function openSheet(kind) {
  // "+" inside a folder saves into that folder
  if (kind === 'add' && currentFolderId() && state.settings.importFolder !== currentFolderId()) saveSettings({ importFolder: currentFolderId() });
  if (kind === 'add') ui.addTab = 'link'; // the "+" always opens on the link, the most common way in
  // wide screen (v48): adding a recipe opens in the right-hand column, not in a sheet
  if (kind === 'add' && isWide() && ['recipes', 'folder'].includes(route().name)) { ui.ctxAdd = true; render(); return; }
  ui.addFlow = kind === 'add';
  modal.onchange = null; modal.oninput = null; modal.onclick = null; modal.onsubmit = null;
  modal.classList.add('sheet');
  ui.sheet = kind;
  modal.innerHTML = `<div class="sheet-body">${sheetHtml(kind)}</div>`;
  modal.onclick = (e) => { if (e.target === modal) { modal.close(); return; } onViewClick(e); };
  modal.onchange = onViewChange;
  modal.oninput = onViewInput;
  modal.onsubmit = onViewSubmit;
  if (!modal.open) modal.showModal();
}

function sheetHtml(kind) {
  if (kind === 'qa-list') return qaSheetHtml('list');
  if (kind === 'qa-pantry') return qaSheetHtml('pantry');
  return kind === 'add' ? addSheetHtml() : '';
}

function refreshSheet() {
  if (!ui.sheet || !modal.open) return;
  const body = modal.querySelector('.sheet-body');
  if (!body) return;
  // quick add: keep the field (and the keyboard); only the "just added" chips change
  const just = body.querySelector('.qa-just');
  if (ui.sheet.startsWith('qa-') && just && !ui.qaRebuild) { just.innerHTML = qaJustHtml(ui.sheet.slice(3)); return; }
  ui.qaRebuild = false;
  const top = body.scrollTop;
  body.innerHTML = sheetHtml(ui.sheet);
  body.scrollTop = top;
}

// The "+" on Ricette (v48): one tab per way in — a link, photos, a whole book, or the empty form.
const ADD_TABS = ['link', 'photo', 'book', 'new'];
function addSheetHtml() {
  const folder = folderOf(state.settings.importFolder) ? state.settings.importFolder : '';
  const tab = ADD_TABS.includes(ui.addTab) ? ui.addTab : 'link';
  const ico = {
    photo: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8a2 2 0 0 1 2-2h2l1.5-2h5L16 6h2a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z"/><circle cx="12" cy="12.5" r="3.5"/></svg>',
    book: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5h6v15H4zM10 5h4v15h-4zM15 6l4-1 3 14-4 1z"/></svg>',
    new: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m13.5 6.5 4 4"/></svg>',
  };
  const body = {
    link: `<form class="import" id="import-form">
      <input type="url" name="url" id="import-url" required placeholder="${esc(t('pasteLink'))}" inputmode="url" autocomplete="off" aria-label="${esc(t('pasteLink'))}">
      <button class="btn primary">${esc(t('import'))}</button>
    </form>`,
    photo: `<div class="add-pane"><span class="ap-ico">${ico.photo}</span><p>${esc(t('addPhotoText'))}</p></div>
      <button type="button" class="btn primary wide photo-import" data-action="photo-import">${esc(t('addPhotoGo'))}</button>`,
    book: `<div class="add-pane"><span class="ap-ico">${ico.book}</span><p>${esc(t('bookIntro'))}</p></div>
      <button type="button" class="btn primary wide book-import" data-action="book-import">${esc(t('chooseBook'))}</button>`,
    new: `<div class="add-pane"><span class="ap-ico">${ico.new}</span><p>${esc(t('addNewText'))}</p></div>
      <button type="button" class="btn primary wide" data-action="new-recipe">${esc(t('create'))}</button>`,
  }[tab];
  return `
  <div class="sheet-head"><h2>${esc(t('addHeading'))} <span class="sh-sub">${esc(t('addTo_recipes'))}</span></h2><button type="button" class="icon sheet-x" data-action="sheet-close" aria-label="${esc(t('close'))}">✕</button></div>
  <div class="add-tabs" role="tablist">${ADD_TABS.map((k) => `<button type="button" role="tab" class="chip ${k === tab ? 'on' : ''}" aria-selected="${k === tab}" data-action="add-tab" data-value="${k}">${esc(t(`addTab_${k}`))}</button>`).join('')}</div>
  ${body}
  <label class="import-folder"><span class="if-l">📁 ${esc(t('saveIn'))}</span>
    <select id="import-folder">${folderOptions(folder)}</select></label>
  ${tab === 'new' ? '' : `<p class="hint">${esc(t('importHintToTry'))}</p>`}`;
}

// ---------- tidying up books imported by an older version ----------

function bookFixPlans(folderId) {
  const inFolder = live('recipes').filter((r) => r.folderId === folderId);
  return Object.entries(booksOf(inFolder)).map(([bookId]) => {
    // the whole book (its recipes may have been moved to other folders since)
    const all = live('recipes').filter((r) => (r.bookId || '') === bookId || String(r.id).startsWith(`r_${bookId}_`));
    return { bookId, ...planBookFix(all) };
  }).filter((p) => p.remove.length || p.changes.length);
}

function bookFixBanner(folderId) {
  const plans = bookFixPlans(folderId);
  if (!plans.length) return '';
  const nRemove = plans.reduce((a, p) => a + p.remove.length, 0);
  const nFix = plans.reduce((a, p) => a + p.changes.length, 0);
  return `<div class="book-fix"><span>🧹 ${esc(t('bookFixBanner', nRemove, nFix))}</span>
    <button class="btn small primary" data-action="book-fix" data-id="${esc(folderId)}">${esc(t('bookFixGo'))}</button></div>`;
}

function openBookFix(folderId) {
  const plans = bookFixPlans(folderId);
  if (!plans.length) return;
  const toRemove = plans.flatMap((p) => p.remove);
  const changes = plans.flatMap((p) => p.changes);
  const what = (c) => [c.patch.times && `⏱ ${t('bookFixTimes')}`, c.patch.nutrition && `🔥 ${t('bookFixNutrition')}`, c.patch.steps && `🧽 ${t('bookFixSteps')}`].filter(Boolean).join(' · ');
  openModal(`
    <h2>🧹 ${esc(t('bookFixTitle'))}</h2>
    ${toRemove.length ? `<h3>${esc(t('bookFixRemove'))}</h3><p class="hint small">${esc(t('bookFixRemoveHint'))}</p>
    <ul class="fix-list">${toRemove.map((x) => `<li><label class="check"><input type="checkbox" name="rm" value="${esc(x.id)}" ${x.sure ? 'checked' : ''}>
      <span><strong>${esc(x.title || '—')}</strong><br><small>${esc(t(`bookFixWhy_${x.reason}`))}</small></span></label></li>`).join('')}</ul>` : ''}
    ${changes.length ? `<h3>${esc(t('bookFixChange'))}</h3><ul class="fix-list">${changes.map((c) => `<li><strong>${esc(c.title)}</strong><br><small>${esc(what(c))}</small></li>`).join('')}</ul>` : ''}
    <div class="button-row">
      <button class="btn primary" value="ok">${esc(t('bookFixApply'))}</button>
      <button class="btn" value="cancel" formnovalidate>${esc(t('cancel'))}</button>
    </div>`, (form) => {
    const picked = new Set([...form.querySelectorAll('input[name=rm]:checked')].map((x) => x.value));
    for (const x of toRemove) {
      if (picked.has(x.id)) remove('recipes', x.id);
      // kept on purpose: don't ask again
      else { const r = get('recipes', x.id); if (r) upsert('recipes', { ...r, bookFixOk: true }, { silent: true }); }
    }
    for (const c of changes) {
      const r = get('recipes', c.id);
      if (r) upsert('recipes', { ...r, ...c.patch }, { silent: true });
    }
    changed();
    toast(t('bookFixDone', picked.size, changes.length));
  });
}

// ---------- sorting, filters, tags ----------

const SORTS = ['new', 'old', 'az', 'za', 'quick', 'active', 'fewest', 'kcal', 'protein', 'cooked', 'recent']; // "with what I have" is the Con la dispensa switch (v34)
function sortKey() { return SORTS.includes(state.settings.sort) ? state.settings.sort : 'new'; }
// "Con la dispensa" (v34): the recipe list ranked by what's at home; replaces the "Cosa cucino?" screen
function withPantry() { return Boolean(ui.withPantry); }

function filters() { return (ui.filters ||= { tags: [], source: '', maxTime: 0, maxActive: 0, ready: '', maxKcal: 0, minProt: 0, archived: false }); }
function filterCount() { const f = filters(); return f.tags.length + (f.source ? 1 : 0) + (f.maxTime ? 1 : 0) + (f.maxActive ? 1 : 0) + (f.ready ? 1 : 0) + (f.maxKcal ? 1 : 0) + (f.minProt ? 1 : 0) + (f.archived ? 1 : 0); }

// ---------- recipe stages (v33): to try, tried, favourite, archived ----------

function stagesMigrated() { return Boolean(pref('stagesV1')); }
function stageOfR(r) { return stageOf(r, stagesMigrated()); }
const SEGS = ['fav', 'try', 'all'];
// the part of the collection shown at the top of Recipes; favourites when there are any
function recipeSeg() {
  if (SEGS.includes(state.settings.recipeSeg)) return state.settings.recipeSeg;
  return stageCounts(live('recipes'), stagesMigrated()).fav ? 'fav' : 'all';
}
function setStage(id, stage) {
  const r = get('recipes', id);
  if (!r || stageOfR(r) === stage) return;
  const before = stageOfR(r);
  upsert('recipes', { ...r, stage }, { silent: true });
  changed();
  toast(t(`stageSet_${stage}`), { undo: () => { const x = get('recipes', id); if (x) { upsert('recipes', { ...x, stage: before }, { silent: true }); changed(); } } });
}
// Once per collection (shared pref): recipes from before v33 get a stage by decision D1.
// Waits for the first sync on a connected device, so a fresh device doesn't decide for recipes it hasn't seen.
// After cooking a recipe that was "to try": where does it go now?
function askHowWasIt(id) {
  openModal(`
    <h2>${esc(t('howWasIt'))}</h2>
    <p class="hint">${esc(get('recipes', id)?.title || '')}</p>
    <div class="choice-list">
      <button type="button" class="btn primary" data-choice="fav">★ ${esc(t('howFav'))}</button>
      <button type="button" class="btn" data-choice="tried">✓ ${esc(t('howTried'))}</button>
      <button type="button" class="btn" data-choice="archived">🗄 ${esc(t('howArchive'))}</button>
    </div>
    <div class="button-row"><button class="btn ghost" value="cancel" formnovalidate>${esc(t('howLater'))}</button></div>`, () => {});
  modal.onclick = (e) => {
    const b = e.target.closest('[data-choice]');
    if (!b) return;
    modal.close();
    setStage(id, b.dataset.choice);
  };
}

function migrateStages() {
  if (stagesMigrated()) return;
  if (isConfigured() && !state.meta.lastSync) return;
  if (!live('recipes').length) return; // nothing to decide yet (and nothing written to an empty repository)
  const plan = stagePlan(live('recipes'));
  for (const { id, stage } of plan) upsert('recipes', { ...get('recipes', id), stage }, { silent: true });
  setPref('stagesV1', Date.now());
  changed();
}
function stageMark(r, seg) {
  const st = stageOfR(r);
  if (st === 'fav') return `<span class="r-star" role="img" aria-label="${esc(t('stage_fav'))}">★</span>`;
  if (seg === 'try' || st === 'tried') return '';
  return `<span class="r-stage st-${st}">${esc(t(`stage_${st}`))}</span>`;
}

function tagDefs() { return live('tagdefs'); }
function tagDef(id) { return tagDefs().find((d) => d.id === id); }
function autoLabel(id) { const d = tagDef(id); return (d && (d.label || d.name)) || originLabel(id) || t(`tag_${id}`); }
// 🇮🇹 Italia / 🌍 Europa — country names come from the browser, in the app language
function countryName(code) {
  try { return new Intl.DisplayNames([getLang()], { type: 'region' }).of(code.toUpperCase()) || code.toUpperCase(); } catch { return code.toUpperCase(); }
}
function originLabel(id) {
  if (id.startsWith('geo_')) return `${flagOf(id.slice(4))} ${countryName(id.slice(4))}`;
  if (id.startsWith('cont_')) return `${CONTINENT_ICON[id.slice(5)] || '🌐'} ${t(`cont_${id.slice(5)}`)}`;
  return '';
}
function tagLabel(tag) { return tag.startsWith('auto:') ? autoLabel(tag.slice(5)) : tag; }

function allTags() {
  const count = new Map();
  for (const r of live('recipes')) for (const tg of tagsOf(r, tagDefs())) count.set(tg, (count.get(tg) || 0) + 1);
  return [...count.entries()].sort((a, b) => b[1] - a[1] || tagLabel(a[0]).localeCompare(tagLabel(b[0])));
}
function tagCount() { return new Map(allTags()); }

// Pinned tags (shared by all devices): shown first in the filters and as quick chips above the recipes.
function pinnedTags() { const v = pref('pinnedTags', []); return Array.isArray(v) ? v : []; }
function isPinned(tg) { return pinnedTags().includes(tg); }
function togglePin(tg) {
  const pins = pinnedTags();
  setPref('pinnedTags', pins.includes(tg) ? pins.filter((x) => x !== tg) : [...pins, tg]);
  changed();
}
function renamePin(from, to) {
  const pins = pinnedTags();
  if (pins.includes(from)) setPref('pinnedTags', [...new Set(pins.map((x) => (x === from ? to : x)))]);
}
function unpin(tg) { if (isPinned(tg)) setPref('pinnedTags', pinnedTags().filter((x) => x !== tg)); }

function chip(label, action, value, on, extra = '') {
  return `<button type="button" class="chip ${on ? 'on' : ''}" data-action="${action}" data-value="${esc(value)}">${esc(label)}${extra}</button>`;
}

const DIET_TAGS = ['veg', 'vegan', 'meat', 'fish'];
const TAGS_SHOWN = 8;

function filterPanel() {
  if (!filtersOpen()) return '';
  const f = filters();
  const tags = allTags();
  const editing = ui.pinEdit;
  const pins = pinnedTags().filter((tg) => tagCount().has(tg));
  const tagChip = ([tg, n]) => editing
    ? `<button type="button" class="chip pin-chip ${pins.includes(tg) ? 'on' : ''}" data-action="pin-toggle" data-value="${esc(tg)}" aria-pressed="${pins.includes(tg)}">${pins.includes(tg) ? '📌 ' : ''}${esc(tagLabel(tg))}</button>`
    : chip(tagLabel(tg), 'f-tag', tg, f.tags.includes(tg), ` <small>${n}</small>`);
  const kind = (tg) => {
    const id = tg.startsWith('auto:') ? tg.slice(5) : null;
    if (id && COURSE_TAGS.includes(id)) return 'course';
    if (id && DIET_TAGS.includes(id)) return 'diet';
    if (id && isOriginTag(id)) return 'origin';
    return 'other';
  };
  // pinned tags live in the quick switches, so their section doesn't repeat them (except while choosing them)
  const byKind = (k) => tags.filter(([tg]) => kind(tg) === k && (editing || !pins.includes(tg)));
  const grid = state.settings.recipeView === 'grid';
  const n = recipeList().list.length;

  const head = `<div class="fp-row">
      ${withPantry() ? `<span class="fp-note">🍳 ${esc(t('sortedByPantry'))}</span>` : `<button type="button" class="fp-sort" data-action="sort-open" aria-expanded="${Boolean(ui.sortOpen)}">${SORT_SVG}<span>${esc(sortLabel())}</span><span class="chev" aria-hidden="true">⌄</span></button>`}
      <button type="button" class="fp-view" data-action="rview" data-value="${grid ? 'list' : 'grid'}">${grid
        ? '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h16"/></svg>'
        : '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="4" width="7" height="7" rx="1"/><rect x="13" y="4" width="7" height="7" rx="1"/><rect x="4" y="13" width="7" height="7" rx="1"/><rect x="13" y="13" width="7" height="7" rx="1"/></svg>'}<span>${esc(t(grid ? 'viewList' : 'viewGrid'))}</span></button>
    </div>
    ${ui.sortOpen && !withPantry() ? sortBox() : ''}`;

  if (editing) {
    const group = (label, l) => (l.length ? `<div class="f-group"><div class="f-sub">${esc(label)}</div><div class="f-chips">${l.map(tagChip).join('')}</div></div>` : '');
    return `<div class="fpanel pin-editing" id="fpanel">
      <div class="f-head-row"><h4 class="f-head">📌 ${esc(t('pinTags'))}</h4><button type="button" class="link-btn" data-action="pin-edit" aria-pressed="true">✓ ${esc(t('done'))}</button></div>
      <p class="hint small">${esc(t('pinHintBar'))}</p>
      ${group(t('tagGroupCourse'), byKind('course'))}${group(t('tagGroupDiet'), byKind('diet'))}${group(t('tagGroupOrigin'), byKind('origin'))}${group(t('tagGroupOther'), byKind('other'))}
    </div>`;
  }

  const quick = `<div class="f-chips fp-quick">
      ${chip(`🍳 ${t('withPantry')}`, 'pantry-toggle', '', withPantry())}
      ${[15, 30, 60].map((m) => chip(`≤ ${m} min`, 'f-time', m, f.maxTime === m)).join('')}
      ${pins.map((tg) => `<button type="button" class="chip pin-q ${f.tags.includes(tg) ? 'on' : ''}" data-action="f-tag" data-value="${esc(tg)}" aria-pressed="${f.tags.includes(tg)}">${esc(tagLabel(tg))}</button>`).join('')}
    </div>`;

  const picked = (l) => l.filter(([tg]) => f.tags.includes(tg)).map(([tg]) => tagLabel(tg));
  const tagSection = (id, label, l) => (l.length ? { id, label, picked: picked(l), body: `<div class="f-chips">${l.map(tagChip).join('')}</div>` } : null);
  const g = (label, body) => `<div class="f-group"><div class="f-sub">${esc(label)}</div><div class="f-chips">${body}</div></div>`;
  const src = { web: t('srcWeb'), book: t('srcBook'), note: t('srcNote') };
  const morePicked = [f.maxActive && `🔪 ≤ ${f.maxActive} min`, f.maxKcal && `≤ ${f.maxKcal} kcal`, f.minProt && `≥ ${f.minProt} g`, f.source && src[f.source], f.ready && t(f.ready === 'all' ? 'readyNow' : 'missingAtMost2'), f.archived && t('archivedOnly')].filter(Boolean);
  const sections = [
    tagSection('course', t('tagGroupCourse'), byKind('course')),
    tagSection('diet', t('tagGroupDiet'), byKind('diet')),
    tagSection('origin', t('tagGroupOrigin'), byKind('origin')),
    tagSection('other', t('tagGroupOther'), byKind('other')),
    { id: 'more', label: t('moreFilters'), picked: morePicked, body: [
      g(`🔪 ${t('activeTimeLabel')}`, [10, 20, 30].map((m) => chip(`≤ ${m} min`, 'f-active', m, f.maxActive === m)).join('')),
      g(`🔥 ${t('calories')} · ${t('perPerson')}`, [400, 600, 800].map((k) => chip(`≤ ${k} kcal`, 'f-kcal', k, f.maxKcal === k)).join('')),
      g(`💪 ${t('protein')} · ${t('perPerson')}`, [15, 25, 35].map((x) => chip(`≥ ${x} g`, 'f-prot', x, f.minProt === x)).join('')),
      g(t('sourceLabel'), [['web', `🌐 ${t('srcWeb')}`], ['book', `📖 ${t('srcBook')}`], ['note', `✍️ ${t('srcNote')}`]].map(([v, l]) => chip(l, 'f-source', v, f.source === v)).join('')),
      g(`🍳 ${t('readyGroup')}`, chip(t('readyNow'), 'f-ready', 'all', f.ready === 'all') + chip(t('missingAtMost2'), 'f-ready', 'two', f.ready === 'two')),
      g(t('archivedOnly'), chip(t('archivedShow'), 'f-archived', '1', f.archived)),
    ].join('') },
  ].filter(Boolean);
  const open = ui.fSec;
  const folds = sections.map((x) => `<div class="f-fold ${open === x.id ? 'open' : ''}" data-sec="${x.id}">
      <button type="button" class="f-fold-head" data-action="f-sec" data-value="${x.id}" aria-expanded="${open === x.id}"><span>${esc(x.label)}</span><small class="${x.picked.length ? 'set' : ''}">${esc(x.picked.join(', ') || t(x.id === 'more' ? 'noLimit' : 'anySource'))}</small><span class="chev" aria-hidden="true">›</span></button>
      ${open === x.id ? `<div class="f-fold-body">${x.body}</div>` : ''}</div>`).join('');

  return `<div class="fpanel" id="fpanel">
    ${head}
    ${quick}
    ${!tags.length ? `<p class="hint small">${esc(t('noTagsYet'))}</p>` : ''}
    <div class="f-folds">${folds}</div>
    <div class="fp-foot">
      <span class="fp-count">${esc(t('nRecipes', n))}</span>
      ${globalPeople() ? `<a class="fp-people" href="#/settings/recipes/people">👥 ${esc(t('people', globalPeople()))}</a>` : ''}
      ${filterCount() ? `<button type="button" class="link-btn f-reset" data-action="f-clear">${esc(t('clearFilters'))}</button>` : ''}
      ${isWide() ? '' : `<button type="button" class="btn small ghost" data-action="filters-toggle">${esc(t('close'))}</button>`}
    </div>
    ${tags.length ? `<p class="f-pin-link"><button type="button" class="link-btn" data-action="pin-edit" aria-pressed="false">📌 ${esc(t('pinTagsBar'))}</button></p>` : ''}
  </div>`;
}

// ---------- v48: one bar for the three tabs, one "+", and three columns on a wide screen ----------

// Wide screens (≥1100 px): the filter panel stays open in a left column, the content takes the middle,
// and a right column holds what the phone shows in sheets (adding, the cart, a recipe's preview).
const WIDE = window.matchMedia('(min-width: 1100px)');
function isWide() { return WIDE.matches; }
const WIDE_ROUTES = ['recipes', 'folder', 'list', 'pantry'];
function wideWrap(kind, mid) {
  if (!isWide()) return mid;
  return `<div class="tri" data-kind="${kind}">
    <aside class="rail" aria-label="${esc(t('viewFilters'))}">${railHtml(kind)}</aside>
    <section class="mid">${mid}</section>
    <aside class="ctx">${ctxHtml(kind)}</aside>
  </div>`;
}
function railHtml(kind) {
  if (kind === 'list') return listPanel();
  if (kind === 'pantry') return pantryPanel();
  return filterPanel();
}
function ctxHtml(kind) {
  if (kind === 'list') return `<div class="ctx-card">${qaSheetHtml('list', true)}</div>${cartBox()}`;
  if (kind === 'pantry') return `<div class="ctx-card">${qaSheetHtml('pantry', true)}</div>`;
  if (ui.ctxAdd) return `<div class="ctx-card">${addSheetHtml()}</div>`;
  return `<button type="button" class="btn primary wide ctx-add" data-action="open-add">+ ${esc(t('addRecipe'))}</button>${previewHtml()}`;
}

// the same "Filtri" button and search row as Ricette (v47), for the list and the pantry
function toolbarHtml({ input, filterAction, count, open }) {
  return `<div class="search-row">
    <div class="searchbar">${input}</div>
    ${isWide() ? '' : `<button type="button" class="f-toggle ${open ? 'open' : ''}" data-action="${filterAction}" aria-expanded="${open}">${FILTER_SVG}<span>${esc(t('filtersTitle'))}</span>${count ? `<span class="f-count">${count}</span>` : ''}</button>`}
  </div>`;
}
// closed: what's in use as ✕ chips, and the view when it isn't the usual one
function closedLine(chips, viewLabel, toggleAction) {
  if (!chips.length && !viewLabel) return '';
  return `<div class="active-chips f-closed">${chips.join('')}${viewLabel ? `<button type="button" class="f-sortline" data-action="${toggleAction}">${SORT_SVG}<span>${esc(viewLabel)}</span></button>` : ''}</div>`;
}
// the view picker: one dropdown, grouped "Group by" / "Single list" (radio rows, as the recipes' sort)
function viewPicker({ label, open, toggleAction, groups, pickAction, shared = [], hint = '' }) {
  return `<div class="fp-row"><button type="button" class="fp-sort" data-action="${toggleAction}" aria-expanded="${open}">${SORT_SVG}<span>${esc(label)}</span><span class="chev" aria-hidden="true">⌄</span></button></div>
    ${open ? `<div class="sort-box view-box">${groups.filter((g) => g.modes.length).map((g) => `<div class="vb-group"><div class="vb-head">${esc(g.title)}</div>
      <div class="sort-list" role="radiogroup" aria-label="${esc(g.title)}">${g.modes.map((m) => `<button type="button" class="sort-opt ${m.on ? 'on' : ''}" role="radio" aria-checked="${m.on}" data-action="${pickAction}" data-value="${m.id}"><span class="dot" aria-hidden="true"></span><span>${esc(m.label)}</span>${shared.includes(m.id) ? `<small>${esc(t('allDevices'))}</small>` : ''}</button>`).join('')}</div></div>`).join('')}
      ${hint ? `<p class="hint small vb-hint">${esc(hint)}</p>` : ''}</div>` : ''}`;
}
const qChip = (label, n, on, attrs) => `<button type="button" class="chip ${on ? 'on' : ''}" ${attrs} aria-pressed="${on}">${esc(label)} <small>${n}</small></button>`;
function panelFoot(countText, canClear, clearAction, toggleAction) {
  return `<div class="fp-foot"><span class="fp-count">${esc(countText)}</span>
    ${canClear ? `<button type="button" class="link-btn f-reset" data-action="${clearAction}">${esc(t('clearFilters'))}</button>` : ''}
    ${isWide() ? '' : `<button type="button" class="btn small ghost" data-action="${toggleAction}">${esc(t('close'))}</button>`}</div>`;
}

// ----- shopping list: panel -----
function listPanelOpen() { return isWide() || Boolean(ui.listPanel); }
function listOpenItems() {
  const q = (ui.listQ || '').trim();
  const match = (i) => !q || itemMatches(i, q, shopNamesOf(i));
  return live('shopping').filter((i) => !i.checked && match(i));
}
function listPanel() {
  if (!listPanelOpen()) return '';
  const f = listFilters();
  const mode = listMode();
  const modes = availableModes(hasShops());
  const base = listOpenItems();
  const ctx = { shops: shopsSorted() };
  const shown = filterItems(base, f, ctx).length;
  const hasLow = live('shopping').some((i) => i.auto && !i.checked);
  const quick = [
    ...shopsSorted().map((s) => qChip(`🏪 ${s.name}`, filterItems(base, { ...f, shop: s.id }, ctx).filter((i) => (i.shops || []).includes(s.id) || !(i.shops || []).length).length, f.shop === s.id, `data-action="sl-filter" data-kind="shop" data-value="${esc(s.id)}"`)),
    ...(hasLow ? [qChip(`🟠 ${t('lowOnly')}`, filterItems(base, { ...f, low: true }, ctx).length, Boolean(f.low), 'data-action="sl-filter" data-kind="low" data-value="1"')] : []),
  ];
  const opt = (m) => ({ id: m, label: t(`listMode_${m}`), on: m === mode });
  return `<div class="fpanel" id="lpanel">
    ${viewPicker({ label: t(`listMode_${mode}`), open: Boolean(ui.lvOpen), toggleAction: 'lv-open', pickAction: 'sl-view', shared: SHARED_MODES, hint: t('listViewHint'),
      groups: [{ title: t('groupBy'), modes: modes.filter((m) => GROUPED_MODES.includes(m)).map(opt) }, { title: t('inLine'), modes: modes.filter((m) => !GROUPED_MODES.includes(m)).map(opt) }] })}
    ${quick.length ? `<div class="f-chips fp-quick">${quick.join('')}</div>` : ''}
    ${panelFoot(t('nItems', shown), listFilterCount(f) > 0, 'list-f-clear', 'lp-toggle')}
  </div>`;
}

// ----- pantry: panel (filters combine: any of the chosen states) -----
const PANTRY_GROUPED = ['dept', 'expiry', 'stock'];
function pantryFilters() {
  if (!Array.isArray(ui.pantryFilters)) ui.pantryFilters = [];
  ui.pantryFilters = ui.pantryFilters.filter((f) => PANTRY_FILTERS.includes(f));
  return ui.pantryFilters;
}
function pantryPanelOpen() { return isWide() || Boolean(ui.pantryPanel); }
function pantryPanel() {
  if (!pantryPanelOpen()) return '';
  const mode = pantryMode();
  const all = live('pantry');
  const fs = pantryFilters();
  const q = (ui.pantryQ || '').trim();
  const shown = all.filter((p) => pantryMatchQ(p, q) && (!fs.length || fs.some((f) => PANTRY_TEST[f](p)))).length;
  const opt = (m) => ({ id: m, label: t(`pMode_${m}`), on: m === mode });
  return `<div class="fpanel" id="ppanel">
    ${viewPicker({ label: t(`pMode_${mode}`), open: Boolean(ui.pvOpen), toggleAction: 'pv-open', pickAction: 'p-mode',
      groups: [{ title: t('groupBy'), modes: PANTRY_GROUPED.map(opt) }, { title: t('inLine'), modes: PANTRY_MODES.filter((m) => !PANTRY_GROUPED.includes(m)).map(opt) }] })}
    <div class="f-chips fp-quick p-filters">${PANTRY_FILTERS.map((f) => qChip(t(`pFilter_${f}`), all.filter(PANTRY_TEST[f]).length, fs.includes(f), `data-action="p-filter" data-value="${f}"`)).join('')}
      <a class="chip suggest-link" href="#/suggest">🍳 ${esc(t('withWhatYouHave'))}</a></div>
    ${panelFoot(t('nProducts', shown), fs.length > 0, 'p-filter-clear', 'pp-toggle')}
  </div>`;
}
function pantryMatchQ(p, q) { return !q || itemMatches(p, q, [p.brand, t(`cat_${deptOf(p)}`), ...(p.barcodes || [])].filter(Boolean)); }

// ----- quick add (the "+" on Spesa and Dispensa): stays open, Enter adds, what was just added shows as chips -----
const PLUS_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>';
function fabHtml(action, value, label, cls = '') {
  return `<button type="button" class="fab ${cls}" data-action="${action}" ${value ? `data-value="${value}"` : ''} aria-label="${esc(label)}">${PLUS_SVG}</button>`;
}
function qaJust(kind) { ui.qaJust ||= {}; return (ui.qaJust[kind] ||= []); }
function qaJustHtml(kind) {
  const list = qaJust(kind);
  if (!list.length) return '';
  return list.map((j) => `<button type="button" class="chip qa-chip" data-action="qa-item" data-kind="${kind}" data-id="${esc(j.id || '')}">✓ ${esc(j.label)}</button>`).join('');
}
function qaSheetHtml(kind, inline = false) {
  const isList = kind === 'list';
  const scanning = !isList && ui.qaMode === 'scan';
  const formId = isList ? 'add-item' : 'add-pantry';
  return `
  <div class="sheet-head"><h2>${esc(t('addHeading'))} <span class="sh-sub">${esc(t(`addTo_${kind}`))}</span></h2>${inline ? '' : `<button type="button" class="icon sheet-x" data-action="sheet-close" aria-label="${esc(t('close'))}">✕</button>`}</div>
  ${isList ? '' : `<div class="add-tabs qa-tabs" role="tablist">${['write', 'scan'].map((m) => `<button type="button" role="tab" class="chip ${(m === 'scan') === scanning ? 'on' : ''}" aria-selected="${(m === 'scan') === scanning}" data-action="qa-mode" data-value="${m}">${esc(t(m === 'scan' ? 'qaScan' : 'qaWrite'))}</button>`).join('')}</div>`}
  ${scanning ? `<p class="qa-text">${esc(t('qaScanText'))}</p><button type="button" class="btn primary wide qa-scan" data-action="qa-scan">▥ ${esc(t('qaScanGo'))}</button>
    <div class="qa-just" aria-live="polite">${qaJustHtml(kind)}</div>`
    : `<form id="${formId}" class="qa-form">
    <div class="qa-row"><input name="item" id="${formId}-input" required placeholder="${esc(t(isList ? 'qaListPh' : 'qaPantryPh'))}" autocomplete="off" enterkeyhint="done" aria-label="${esc(t(isList ? 'qaListPh' : 'qaPantryPh'))}">
      ${inline ? `<button class="btn primary add-btn" aria-label="${esc(t('add'))}">+</button>` : ''}</div>
    ${isList ? '' : `<div class="qa-place" role="group" aria-label="${esc(t('placeGoes'))}"><span>${esc(t('placeGoes'))}</span>${['auto', ...PLACES].map((k) => `<button type="button" class="chip ${qaPlace() === k ? 'on' : ''}" aria-pressed="${qaPlace() === k}" data-action="qa-place" data-value="${k}">${esc(t(k === 'auto' ? 'placeAuto' : `place_${k}`))}</button>`).join('')}</div>`}
    <div class="qa-just" aria-live="polite">${qaJustHtml(kind)}</div>
    <p class="hint small">${esc(t(isList ? 'qaListHint' : 'qaPantryHint'))}</p>
    ${inline ? '' : `<div class="sheet-foot"><button class="btn primary">${esc(t('add'))}</button><button type="button" class="btn ghost" data-action="sheet-close">${esc(t('close'))}</button></div>`}
  </form>`}`;
}
// "2 l latte, detersivo piatti, 1 kg farina" → three entries; "1,5 kg" stays one (a comma right before a digit is a decimal)
function splitAdd(text) { return String(text || '').split(/\n|;|,(?!\d)/).map((s) => s.trim()).filter(Boolean); }
// "6 uova scade 20/11" → { text: '6 uova', expires: '2026-11-20' }; only with a word for "expires" in front
const EXPIRY_WORDS = /(?:^|\s)(?:scade(?:\s+il)?|scadenza|bis|mhd|läuft\s+ab|exp(?:ires)?|use\s+by|best\s+before)\s+(\d{1,2})[./-](\d{1,2})(?:[./-](\d{2,4}))?\.?\s*$/i;
function splitExpiry(text) {
  const m = String(text).match(EXPIRY_WORDS);
  if (!m) return { text, expires: '' };
  const today = todayStr();
  let y = m[3] ? Number(m[3].length === 2 ? `20${m[3]}` : m[3]) : Number(today.slice(0, 4));
  const iso = (yy) => `${yy}-${String(m[2]).padStart(2, '0')}-${String(m[1]).padStart(2, '0')}`;
  // no year and already long past: next year's date
  if (!m[3] && (daysUntil(iso(y)) ?? 0) < -60) y += 1;
  const d = iso(y);
  if (Number.isNaN(Date.parse(`${d}T00:00:00Z`))) return { text, expires: '' };
  return { text: String(text).slice(0, m.index).trim(), expires: d };
}
function pushJust(kind, entries) {
  ui.qaJust ||= {};
  ui.qaJust[kind] = [...entries.reverse(), ...qaJust(kind)].slice(0, 8);
}
function addQuick(kind, value) {
  const parts = splitAdd(value);
  const just = [];
  if (kind === 'list') {
    for (const raw of parts) {
      const ing = parseIngredient(raw);
      if (!ing.name) continue;
      const had = live('shopping').find((s) => !s.checked && !s.auto && sameFood(s, ing));
      const item = addToShopping(ing, '');
      just.push({ label: had ? t('alreadyOnList', ing.name) : ing.name, id: item?.id || had?.id });
    }
  } else {
    for (const raw of parts) {
      const { text, expires } = splitExpiry(raw);
      const ing = parseIngredient(text);
      if (!ing.name) continue;
      const existing = findPantry(ing.name);
      if (existing && isLevel(existing)) {
        upsert('pantry', { ...existing, level: 'ok', ...(expires ? { expires } : {}) }, { silent: true });
        just.push({ label: `${existing.name} · ${t('level_ok')}`, id: existing.id });
      } else if (existing) {
        const add = ing.qty == null ? 0 : convert(ing.qty, ing.unit, existing.unit);
        upsert('pantry', { ...existing, qty: round((num(existing.qty) || 0) + (add ?? 0)), ...(expires ? { expires: earlier(existing.expires, expires) || expires } : {}), ...(qaPlace() !== 'auto' ? { place: qaPlace() } : {}) }, { silent: true });
        just.push({ label: existing.name, id: existing.id });
      } else {
        const chosen = qaPlace() === 'auto' ? null : qaPlace();
        const p = upsert('pantry', { id: uid(), name: ing.name, qty: ing.qty ?? 1, unit: ing.unit, min: null, target: null, addedAt: Date.now(), ...(expires ? { expires } : {}), ...(chosen ? { place: chosen } : {}), ...foodFields(ing.name) }, { silent: true });
        just.push({ label: [ing.name, placeName(placeOf(p)).toLowerCase(), expires ? expiryText(daysUntil(expires)) : ''].filter(Boolean).join(' · '), id: p.id });
      }
    }
    ensureLowItems();
  }
  if (!just.length) return;
  pushJust(kind, just);
  changed();
}
// v50: where the pantry's quick add puts new things: 'auto' (each by its guess, nothing stored) or a place
function qaPlace() { return ui.qaPlace || (pantryPlace() === 'all' ? 'auto' : pantryPlace()); }
function openQuickAdd(kind) {
  if (kind === 'pantry') ui.qaPlace = null;
  ui.qaJust ||= {};
  ui.qaJust[kind] = [];
  if (isWide()) { document.getElementById(kind === 'list' ? 'add-item-input' : 'add-pantry-input')?.focus(); return; }
  openSheet(`qa-${kind}`);
  setTimeout(() => modal.querySelector('input[name=item]')?.focus(), 30);
}

// ----- wide screen: the cart beside the list, a recipe's preview beside the recipes -----
function cartBox() {
  const done = live('shopping').filter((i) => i.checked).sort(byItemOrder);
  const opts = { labels: listLabels(), fmt: LIST_FMT, mode: listMode(), drag: false, selecting: false, isSelected: () => false };
  return `<div class="ctx-card cart-box"><div class="cb-head"><h2>${esc(t('inCart'))}</h2><small>${done.length}</small></div>
    ${done.length ? `${rowsHtml(done, opts)}<button type="button" class="btn primary wide" data-action="sl-cart-main">📦 ${esc(t('putAway'))}</button><p class="hint small">${esc(t('putAwayExplain'))}</p>` : `<p class="hint small">${esc(t('listIntro'))}</p>`}</div>`;
}
function previewHtml() {
  const list = recipeList().list;
  const r = (ui.preview && get('recipes', ui.preview)) || list[0];
  if (!r) return `<p class="hint">${esc(t('previewHint'))}</p>`;
  const n = servingsFor(r);
  const base = r.servings || 4;
  const pantry = live('pantry');
  const tm = timesOf(r);
  const ings = ingredientsOf(r).filter((i) => i.name);
  const missing = pantryCoverage(r, pantry, { servings: n, basics: state.settings.basics !== false }).missing.length;
  return `<div class="ctx-card preview">
    <a class="pv-photo" href="#/recipe/${encodeURIComponent(r.id)}">${photoTag(coverOf(r), { fallback: r.image })}<span>${esc((r.title || '?').charAt(0))}</span></a>
    <h2 class="pv-title">${esc(r.title)}</h2>
    <p class="pv-meta">${[tm.total ? `⏱ ${tm.estimated ? '≈' : ''}${fmtMin(tm.total)}` : '', t('people', n), r.cookedCount ? t('cookedN', r.cookedCount) : ''].filter(Boolean).map(esc).join(' · ')}</p>
    <div class="pv-acts"><a class="btn primary" href="#/recipe/${encodeURIComponent(r.id)}">${esc(t('openRecipe'))}</a>
      ${missing ? `<button type="button" class="btn" data-action="to-list" data-id="${esc(r.id)}">🛒 ${esc(t('nToList', missing))}</button>` : ''}</div>
    <ul class="pv-ings">${ings.map((i) => {
      const p = findPantryItem(i, pantry);
      const have = Boolean(p && atHome(p));
      const q = i.qty == null ? '' : qtyText((i.qty * n) / base, i.unit);
      return `<li><b>${esc(q)}</b><span>${esc(i.name)}</span><small class="${have ? 'have' : 'miss'}">${esc(t(have ? 'ingHave' : 'ingMissing'))}</small></li>`;
    }).join('')}</ul>
  </div>`;
}

function expiringIds() { return new Set(expiringItems().map((x) => x.p.id)); }

// Browsing = folders and the recipes in this folder; otherwise a flat list (a part of the collection, a search, filters).
function isBrowsing() {
  const filtering = Boolean(normalizeName(ui.search)) || filterCount() > 0;
  return !filtering && !withPantry() && (Boolean(currentFolderId()) || recipeSeg() === 'all');
}

function cardsHtml() {
  const filtering = Boolean(normalizeName(ui.search)) || filterCount() > 0;
  const browsing = isBrowsing();
  if (withPantry()) return pantryResults(recipeList().ranked);
  const { list, coverage } = recipeList();
  const everywhere = Boolean(normalizeName(ui.search)) && !currentFolderId() && recipeSeg() !== 'all';
  const head = filtering ? `<p class="result-count">${esc(t('nRecipes', list.length))}${everywhere ? ` · ${esc(t('inWholeCollection'))}` : ''}</p>` : '';
  const body = state.settings.recipeView === 'grid' ? recipeCards(list, coverage, !browsing) : recipeRows(list, coverage, !browsing);
  return (browsing ? folderTiles(childFolders(currentFolderId())) : '') + head + body;
}

function recipeRows(list, coverage, flat) {
  if (!list.length) return emptyRecipes(flat);
  const seg = currentFolderId() ? 'folder' : recipeSeg();
  return `<div class="rlist">${list.map((r) => {
    const tg = tagsOf(r, tagDefs());
    const course = tg.find((x) => x.startsWith('auto:') && COURSE_TAGS.includes(x.slice(5)));
    const geo = tg.find((x) => x.startsWith('auto:geo_'));
    const tm = timesOf(r);
    const meta = [
      tm.total ? `${tm.estimated ? '≈' : ''}${fmtMin(tm.total)}` : '',
      course ? tagLabel(course) : '',
      geo ? String(tagLabel(geo)).split(' ')[0] : '',
      r.cookedCount ? t('cookedN', r.cookedCount) : '',
    ].filter(Boolean).join(' · ');
    const c = coverage.get(r.id);
    const cov = c && c.total ? (c.missing.length ? `<span class="r-cov missing">${esc(t('missingList', c.missing.slice(0, 3).map((m) => m.name).join(', ')))}</span>` : `<span class="r-cov have">✓ ${esc(t('haveAll'))}</span>`) : '';
    return `<a class="rrow ${isWide() && ui.preview === r.id ? 'sel' : ''}" href="#/recipe/${encodeURIComponent(r.id)}">
      <span class="rthumb">${photoTag(coverOf(r), { fallback: r.image })}<span>${esc((r.title || '?').charAt(0))}</span></span>
      <span class="rbody"><span class="card-title">${esc(r.title)}</span>
        <span class="rmeta">${sourceIcon(r)}${esc(meta)}</span>
        ${cov}
        ${flat && recipeFolderId(r) ? `<span class="rmeta">📁 ${esc(folderPath(r.folderId).map((x) => x.name).join(' › '))}</span>` : ''}</span>
      ${stageMark(r, seg)}
    </a>`;
  }).join('')}</div>`;
}

// Nothing to show (v43): one empty state per reason, each with the one thing to do next.
function emptyRecipes(flat) {
  const folderId = currentFolderId();
  const q = normalizeName(ui.search);
  const nf = filterCount();
  if (filters().archived && !q && nf === 1) {
    return emptyState({ size: 'small', icon: 'archive', title: t('esArchivedTitle'), text: t('noArchived'), main: { label: t('esShowOthers'), action: 'f-clear' } });
  }
  if (q || nf) {
    const inPart = !folderId && recipeSeg() !== 'all' && !q;
    const main = inPart ? { label: t('searchAll'), action: 'seg', data: { value: 'all', keep: '1' } }
      : nf ? { label: t('esClearFilters'), action: 'f-clear' } : { label: t('clearSearch'), action: 'recipes-q-clear' };
    const second = q && nf ? { label: t('clearSearch'), action: 'recipes-q-clear' } : null;
    return emptyState({ size: 'small', icon: 'search', title: t('noMatches'), text: q ? t('esNoMatchSearch', ui.search.trim()) : t('esNoMatchFilters'), main, second });
  }
  if (folderId) {
    return childFolders(folderId).length ? '' : emptyState({ size: 'small', icon: 'folder', title: t('folderEmpty'), text: t('esFolderText'), main: { label: t('addRecipe'), action: 'open-add' } });
  }
  // nothing at all yet: the welcome, whichever segment is selected
  if (!live('recipes').length && !childFolders(null).length) {
    return emptyState({ icon: 'book', title: t('esNoRecipesTitle'), text: t('esNoRecipesText'), main: { label: t('addRecipe'), action: 'open-add' },
      second: isConfigured() ? null : { label: t('connectGithub'), href: '#/settings/sync' } });
  }
  if (flat && recipeSeg() === 'fav') {
    return emptyState({ size: 'small', icon: 'star', title: t('esNoFavTitle'), text: t('esNoFavText'), main: { label: t('searchAll'), action: 'seg', data: { value: 'all' } } });
  }
  if (flat && recipeSeg() === 'try') {
    return emptyState({ size: 'small', icon: 'inbox', title: t('esNoTryTitle'), text: t('esNoTryText'), main: { label: t('addRecipe'), action: 'open-add' } });
  }
  return '';
}

// The empty pantry: a few common staples to tick, added in one go as C'è / Poca / Finita products
const START_STAPLES = ['olive-oil', 'salt', 'pepper', 'flour', 'pasta', 'rice', 'sugar', 'coffee', 'canned-tomatoes', 'vinegar', 'garlic', 'onion'];
function emptyPantry() {
  const picked = ui.pantryStart || (ui.pantryStart = new Set());
  const lang = getLang();
  const chips = START_STAPLES.filter((id) => foodRec(id)).map((id) => {
    const on = picked.has(id);
    return `<button type="button" class="chip${on ? ' on' : ''}" data-action="es-staple" data-id="${esc(id)}" aria-pressed="${on}">${on ? '✓ ' : ''}${esc(foodName(id, lang))}</button>`;
  }).join('');
  const n = picked.size;
  return emptyState({ icon: 'pantry', tone: 'green', title: t('esPantryTitle'), text: t('esPantryText'), extra: `<div class="chips es-chips">${chips}</div>`,
    main: { label: n ? t('esAddStaples', n) : t('esPickStaples'), action: 'es-staples-add', disabled: !n }, second: { label: t('esTypeOther'), action: 'es-type' } });
}
function addStartStaples() {
  const lang = getLang();
  let n = 0;
  for (const id of ui.pantryStart || []) {
    const name = foodName(id, lang);
    if (!name || findPantry(name)) continue;
    upsert('pantry', { id: uid(), name, qty: null, unit: '', min: null, target: null, track: 'level', level: 'ok', addedAt: Date.now(), food: id }, { silent: true });
    n++;
  }
  ui.pantryStart = null;
  changed();
  if (n) toast(t('staplesSaved', n));
}

function recipeList() {
  const q = normalizeName(ui.search);
  const f = filters();
  const filtering = Boolean(q) || filterCount() > 0;
  const folderId = currentFolderId();
  const seg = recipeSeg();
  const browsing = isBrowsing();
  const needCoverage = f.ready || withPantry();
  const pantry = live('pantry');
  const exp = expiringIds();
  const coverage = new Map();
  const cov = (r) => { if (!coverage.has(r.id)) coverage.set(r.id, pantryCoverage(r, pantry, { basics: state.settings.basics !== false, expiringIds: exp, servings: globalPeople() || undefined })); return coverage.get(r.id); };
  // Searching or filtering looks through every folder; otherwise show this folder's recipes.
  let list = live('recipes').filter((r) => {
    const st = stageOfR(r);
    if (f.archived) { if (st !== 'archived') return false; } else if (st === 'archived') return false;
    // typing a name finds it anywhere; filters alone stay within the chosen part
    if (!folderId && !f.archived && seg !== 'all' && !q && st !== seg) return false;
    if (browsing) return recipeFolderId(r) === folderId;
    if (q && !(normalizeName(r.title).includes(q) || normalizeName(r.source?.book).includes(q)
      || tagsOf(r, tagDefs()).some((tg) => normalizeName(tagLabel(tg)).includes(q))
      || ingredientsOf(r).some((i) => normalizeName(i.name).includes(q)))) return false;
    if (f.tags.length) { const tg = tagsOf(r, tagDefs()); if (!f.tags.every((x) => tg.includes(x))) return false; }
    if (f.source && (r.source?.type || 'web') !== f.source) return false;
    if (f.maxTime && timesOf(r).total > f.maxTime) return false;
    if (f.maxActive && timesOf(r).active > f.maxActive) return false;
    if (f.maxKcal || f.minProt) {
      const nu = nutritionOf(r);
      if (!nu) return false;
      if (f.maxKcal && nu.perServing.kcal > f.maxKcal) return false;
      if (f.minProt && nu.perServing.protein < f.minProt) return false;
    }
    if (f.ready) { const c = cov(r); if (!c.total || c.missing.length > (f.ready === 'all' ? 0 : 2)) return false; }
    return true;
  });
  const title = (r) => String(r.title || '');
  const sorters = {
    new: (a, b) => (b.createdAt || 0) - (a.createdAt || 0),
    old: (a, b) => (a.createdAt || 0) - (b.createdAt || 0),
    az: (a, b) => title(a).localeCompare(title(b), getLang()),
    za: (a, b) => title(b).localeCompare(title(a), getLang()),
    quick: (a, b) => (timesOf(a).total || 1e9) - (timesOf(b).total || 1e9),
    active: (a, b) => (timesOf(a).active || 1e9) - (timesOf(b).active || 1e9) || (timesOf(a).total - timesOf(b).total),
    fewest: (a, b) => (a.ingredients || []).length - (b.ingredients || []).length,
    kcal: (a, b) => (nutritionOf(a)?.perServing.kcal ?? Infinity) - (nutritionOf(b)?.perServing.kcal ?? Infinity) || title(a).localeCompare(title(b)),
    protein: (a, b) => (nutritionOf(b)?.perServing.protein ?? -1) - (nutritionOf(a)?.perServing.protein ?? -1) || title(a).localeCompare(title(b)),
    cooked: (a, b) => (b.cookedCount || 0) - (a.cookedCount || 0) || title(a).localeCompare(title(b)),
    recent: (a, b) => (b.lastCooked || 0) - (a.lastCooked || 0) || title(a).localeCompare(title(b)),
  };
  if (withPantry()) {
    const ranked = rankByPantry(list, pantry, { basics: state.settings.basics !== false, expiringIds: exp, by: suggestSort(), daysLeft: (p) => daysUntil(p.expires), servings: globalPeople() || undefined });
    for (const x of ranked) coverage.set(x.r.id, x.c);
    return { list: ranked.map((x) => x.r), coverage, ranked };
  }
  const cmp = sorters[sortKey()];
  list.sort(sortReversed() && !['old', 'za'].includes(sortKey()) ? (a, b) => cmp(b, a) : cmp);
  if (needCoverage) for (const r of list) cov(r);
  return { list, coverage };
}

function coverageBadge(c) {
  if (!c || !c.total) return '';
  if (!c.missing.length) return `<span class="have-all">✓ ${esc(t('haveAll'))}</span>`;
  return `<span class="missing">${esc(t('missingN', c.missing.length))}</span>`;
}

function recipeCards(list, coverage, filtering) {
  const folderId = currentFolderId();
  if (!list.length) return folderId !== undefined ? emptyRecipes(filtering) : '';
  return `<div class="cards">${list.map((r) => {
    const tags = tagsOf(r, tagDefs()).slice(0, 3);
    return `
    <a class="card ${isWide() && ui.preview === r.id ? 'sel' : ''}" href="#/recipe/${encodeURIComponent(r.id)}">
      <div class="thumb">${photoTag(coverOf(r), { fallback: r.image })}<span>${esc((r.title || '?').charAt(0))}</span></div>
      <div class="card-body">
        <div class="card-title">${esc(r.title)}</div>
        <div class="card-meta">${sourceIcon(r)}${esc(t('people', servingsFor(r)))}${timesOf(r).total ? ` · ⏱ ${timesOf(r).estimated ? '≈' : ''}${esc(fmtMin(timesOf(r).total))}` : ''}</div>
        ${cardNutrition(r)}
        ${coverage.has(r.id) ? `<div class="card-meta">${coverageBadge(coverage.get(r.id))}</div>` : ''}
        ${tags.length ? `<div class="card-tags">${tags.map((tg) => `<span class="tag ${tg.startsWith('auto:') ? 'auto' : ''}">${esc(tagLabel(tg))}</span>`).join('')}</div>` : ''}
        ${filtering && recipeFolderId(r) ? `<div class="card-meta">📁 ${esc(folderPath(r.folderId).map((x) => x.name).join(' › '))}</div>` : ''}
      </div>
    </a>`;
  }).join('')}</div>`;
}


// ---------- times: active work and waiting ----------

const timesCache = new Map();
function timesOf(r) {
  const key = `${r.id}|${r.updatedAt || ''}`;
  if (!timesCache.has(key)) { if (timesCache.size > 3000) timesCache.clear(); timesCache.set(key, recipeTimes(r)); }
  return timesCache.get(key);
}

function timesLine(r) {
  const tm = timesOf(r);
  if (!tm.total) return '';
  const est = tm.estimated ? '≈ ' : '';
  return `<span class="times" title="${esc(tm.estimated ? t('timesEstimated') : t('timesFromRecipe'))}">⏱ ${est}${esc(fmtMin(tm.total))}
    <small>🔪 ${esc(fmtMin(tm.active))} ${esc(t('activeTime'))}${tm.waiting ? ` · ⏳ ${esc(fmtMin(tm.waiting))} ${esc(t('waitTime'))}` : ''}${tm.estimated ? ` · ${esc(t('estimateShort'))}` : ''}</small></span>`;
}

// ---------- calories and protein ----------


function nutritionBox(r, n) {
  const nu = nutritionOf(r);
  if (!nu) return `<p class="hint small nutri-none">🔥 ${esc(t('nutriNone'))}</p>`;
  const base = nu.servings;
  const f = n / base;
  return `<section class="nutri" id="nutri" aria-label="${esc(t('nutrition'))}">
    <div class="nutri-main">
      <span class="nutri-kcal"><strong>${nu.stated ? '' : '≈ '}${kcalText(nu.perServing.kcal)}</strong> kcal</span>
      <span class="nutri-prot"><strong>${protText(nu.perServing.protein)} g</strong> ${esc(t('protein'))}</span>
      <small>${esc(t('perPerson'))}${nu.stated ? ` · ${esc(t(r.source?.type === 'book' ? 'nutriFromBook' : 'nutriFromSource'))}` : ''}</small>
    </div>
    <div class="nutri-total">${esc(t('nutriTotal', n))}: <strong>${kcalText(nu.kcal * f)} kcal</strong> · <strong>${protText(nu.protein * f)} g</strong> ${esc(t('protein'))}</div>
    ${nu.partial ? `<p class="hint small warn">${esc(t('nutriPartial', nu.unknown.join(', ')))}</p>` : ''}
    ${nu.stated ? '' : `<details class="nutri-details"><summary>${esc(t('nutriHow'))}</summary>
      <ul>${nu.items.map((i) => `<li><span>${esc(i.name)}</span><small>${esc(qtyText(Math.round(i.grams * f), 'g'))}</small><span>${kcalText(i.kcal * f)} kcal</span><span>${protText(i.protein * f)} g</span></li>`).join('')}</ul>
      <p class="hint small">${esc(t('nutriExplain'))}${nu.skipped ? ` ${esc(t('nutriSkipped', nu.skipped))}` : ''}</p>
    </details>`}
  </section>`;
}

function nutritionLine(servings, ingredients) {
  const nu = estimateNutrition({ servings: Math.max(1, Number(servings) || 4), ingredients });
  if (!nu) return `🔥 ${esc(t('nutriNone'))}`;
  return `🔥 ≈ <strong>${kcalText(nu.perServing.kcal)} kcal</strong> · <strong>${protText(nu.perServing.protein)} g</strong> ${esc(t('protein'))} ${esc(t('perPerson'))}${nu.partial ? ` <small class="warn">(${esc(t('nutriUnknownShort', nu.unknown.length))})</small>` : ''}`;
}

function cardNutrition(r) {
  const nu = nutritionOf(r);
  if (!nu) return '';
  return `<div class="card-nutri" title="${esc(t('perPerson'))}">🔥 ${kcalText(nu.perServing.kcal)} kcal · 💪 ${protText(nu.perServing.protein)} g</div>`;
}

// ---------- what can I cook? ----------

const SUGGEST_SORTS = ['have', 'expiring'];
function suggestSort() { return SUGGEST_SORTS.includes(state.settings.suggestSort) ? state.settings.suggestSort : 'have'; }

function suggestions(by = suggestSort()) {
  return rankByPantry(live('recipes'), live('pantry'), {
    basics: state.settings.basics !== false, expiringIds: expiringIds(), by, daysLeft: (p) => daysUntil(p.expires), servings: globalPeople() || undefined,
  });
}

// pantry items with a date that this recipe would use, soonest first
function datedUses(c) {
  return c.matched.map((p) => ({ p, d: daysUntil(p.expires) })).filter((x) => x.d != null).sort((a, b) => a.d - b.d);
}

function missingText(m) {
  if (m.have > 0 && m.need != null) return `${m.name} (${t('haveOf', qtyText(m.have, m.unit), qtyText(m.need, m.unit))})`;
  return m.name;
}

// "Con la dispensa": recipes ranked by what's at home, with what's missing and what it uses up
function pantryResults(ranked) {
  const pantryEmpty = !live('pantry').some(atHome);
  if (pantryEmpty) return emptyState({ size: 'small', icon: 'pantry', tone: 'green', title: t('esSuggestTitle'), text: t('pantryEmptyForSuggest'), main: { label: t('tabPantry'), href: '#/pantry' } });
  const by = suggestSort();
  const list = ranked.slice(0, 60);
  const expSoon = new Map(expiringItems().map((x) => [x.p.id, x.d]));
  const noDates = by === 'expiring' && !live('pantry').some((p) => p.expires && atHome(p));
  let divider = false;
  const item = ({ r, c }) => {
    let head = '';
    if (by === 'expiring' && c.soonest == null && !divider) { divider = true; head = `<li class="s-divider">${esc(t('noDatedIngredients'))}</li>`; }
    const dated = by === 'expiring' ? datedUses(c).slice(0, 4) : [];
    return `${head}
    <li>
      <a class="s-main" href="#/recipe/${encodeURIComponent(r.id)}">
        <span class="s-thumb">${photoTag(coverOf(r), { fallback: r.image })}<span>${esc((r.title || '?').charAt(0))}</span></span>
        <span class="s-text">
          <strong class="card-title">${esc(r.title)}</strong>
          <span class="s-meter" title="${esc(t('haveShare', c.have.length, c.total))}"><span style="width:${Math.round(c.ratio * 100)}%"></span></span>
          ${c.missing.length ? `<span class="missing">${esc(t('missingN', c.missing.length))}: ${esc(c.missing.map(missingText).join(', '))}</span>`
            : `<span class="have-all">✓ ${esc(t('haveAll'))}</span>`}
          ${dated.length ? `<span class="uses">⏳ ${esc(dated.map((x) => `${x.p.name} (${expiryText(x.d)})`).join(', '))}</span>`
            : c.uses.length ? `<span class="uses">♻️ ${esc(t('usesExpiring'))}: ${esc(c.uses.map((p) => `${p.name} (${expiryText(expSoon.get(p.id) ?? 0)})`).join(', '))}</span>` : ''}
        </span>
      </a>
      ${c.missing.length ? `<button class="btn small" data-action="add-missing" data-id="${esc(r.id)}">🛒 ${esc(t('addMissing'))}</button>` : ''}
    </li>`;
  };
  return `${noDates ? `<p class="hint warn">${esc(t('noExpiryDates'))}</p>` : ''}
    ${list.length ? `<ul class="suggest">${list.map(item).join('')}</ul>` : `<p class="empty">${esc(t('noMatches'))}</p>`}
    ${onlineSection()}`;
}

// the bar above the results while "Con la dispensa" is on
function pantryBar() {
  const by = suggestSort();
  return `<div class="pantry-bar">
    <div class="pb-head"><strong>🍳 ${esc(t('withPantry'))}</strong>
      <button type="button" class="link-btn" data-action="pantry-toggle">${esc(t('turnOff'))}</button></div>
    <div class="seg two" role="radiogroup" aria-label="${esc(t('sortBy'))}">
      ${SUGGEST_SORTS.map((k) => `<button type="button" role="radio" aria-checked="${k === by}" class="seg-btn ${k === by ? 'on' : ''}" data-action="suggest-sort" data-value="${k}">${esc(t(`suggest_${k}`))}</button>`).join('')}
    </div>
    <p class="hint">${esc(t(`suggestHint_${by}`))}${globalPeople() ? ` ${esc(t('suggestForPeople', globalPeople()))}` : ''}</p>
    <label class="check"><input type="checkbox" id="basics" ${state.settings.basics !== false ? 'checked' : ''}> ${esc(t('basicsAlways'))}</label>
  </div>`;
}

function addMissingToList(id) {
  const r = get('recipes', id);
  if (!r) return;
  const c = pantryCoverage(r, live('pantry'), { basics: state.settings.basics !== false, servings: globalPeople() || undefined });
  for (const m of c.missing) addToShopping({ name: m.name, qty: m.short == null ? null : round(m.short), unit: m.unit }, r.title);
  changed();
  toast(t('addedToList', c.missing.length));
}

// Folder cover: chosen photo, otherwise the newest recipe photo inside the folder.
function folderCover(f) {
  if (f.cover) return f.cover;
  const ids = descendantIds(f.id);
  const r = live('recipes').filter((x) => ids.has(recipeFolderId(x)) && coverOf(x)).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))[0];
  return r ? coverOf(r) : '';
}

function folderTiles(folders) {
  if (!folders.length) return '';
  return `<div class="folders">${folders.map((f) => {
    const cover = folderCover(f);
    return `
    <a class="folder-card" href="${folderHref(f.id)}">
      <div class="f-thumb">${cover ? photoTag(cover) : ''}
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg></div>
      <div class="f-body"><span class="folder-name">${esc(f.name)}</span><small>${esc(t('nRecipes', countIn(f.id)))}</small></div>
      <button type="button" class="f-menu" data-action="folder-edit" data-id="${esc(f.id)}" aria-label="${esc(t('editFolder'))}">⋯</button>
    </a>`;
  }).join('')}</div>`;
}

function sourceIcon(r) {
  if (r.source?.type === 'book') return '<span class="src-ico" title="book">📖</span> ';
  if (r.source?.type === 'note') return '<span class="src-ico" title="note">✍️</span> ';
  return '';
}

function sourceLabel(src) {
  if (!src) return '';
  if (src.type === 'book') return `📖 ${src.book || t('fromBook')}${src.page ? `, ${t('pageShort')} ${src.page}` : ''}`;
  if (src.type === 'note') return `✍️ ${t('fromNote')}`;
  return '';
}

const PHOTO_ERRORS = { no_text: 'errNoText', not_a_recipe: 'errNotRecipe', ocr_unavailable: 'errOcr' };

const BOOK_ERRORS = { no_recipes_found: 'errBookNoRecipes', no_text: 'errBookNoText', unsupported_format: 'errBookFormat', job_failed: 'errBookJob' };

function bookItem(q) {
  const name = q.bookTitle || q.book || q.file?.split('/').pop() || '';
  if (q.status === 'done') {
    return `<div class="queue done book">
      <div class="q-main"><span class="q-book">📚</span><div><strong>${esc(t('bookDone', q.count || 0))}</strong><br><small>${esc(name)}</small></div></div>
      <div class="actions">
        ${q.bookFolder && folderOf(q.bookFolder) ? `<button class="btn small primary" data-action="open-book" data-id="${esc(q.bookFolder)}">${esc(t('openFolder'))}</button>` : ''}
        <button class="btn small ghost" data-action="q-remove" data-id="${esc(q.id)}">${esc(t('ok'))}</button>
      </div></div>`;
  }
  if (q.status === 'error') {
    return `<div class="queue error book">
      <div class="q-main"><span class="q-book">📚</span><div><strong>${esc(t(BOOK_ERRORS[q.error] || 'errBook'))}</strong><br><small>${esc(name)}</small></div></div>
      <div class="actions">
        <button class="btn small" data-action="q-retry" data-id="${esc(q.id)}">${esc(t('retry'))}</button>
        <button class="btn small ghost" data-action="q-remove" data-id="${esc(q.id)}">${esc(t('remove'))}</button>
      </div></div>`;
  }
  const waiting = !isConfigured() || !navigator.onLine || state.meta.dirty;
  const pr = q.progress && q.progress.pages ? q.progress : null;
  const pct = pr ? Math.min(100, Math.round((pr.page / pr.pages) * 100)) : 0;
  return `<div class="queue pending book">
    <div class="q-main"><span class="q-book">📚</span><div><span class="spinner"></span> ${esc(t(waiting ? 'bookUploading' : 'bookReading'))}<br><small>${esc(name)}</small>
      ${pr && !waiting ? `<div class="book-progress"><progress max="100" value="${pct}" aria-label="${esc(t('bookProgress', pr.page, pr.pages))}"></progress><small>${esc(t('bookProgress', pr.page, pr.pages))}</small></div>` : ''}
      <small class="hint">${esc(t('bookReadingHint'))}</small></div></div>
    <div class="actions"><button class="btn small ghost" data-action="q-remove" data-id="${esc(q.id)}">${esc(t('remove'))}</button></div></div>`;
}

function queueItem(q) {
  if (q.type === 'book') return bookItem(q);
  let host = q.url;
  try { host = new URL(q.url).hostname.replace(/^www\./, ''); } catch { /* keep url */ }
  const isPhoto = q.type === 'photo';
  const thumb = isPhoto && q.scans?.[0] ? `<span class="q-thumb">${photoTag(q.scans[0])}</span>` : '';
  if (isPhoto) host = sourceLabel({ type: q.kind, book: q.book, page: q.page });
  if (q.status === 'error') {
    const why = isPhoto ? t(PHOTO_ERRORS[q.error] || 'photoFailed') : t('importFailed');
    return `<div class="queue error">
      <div class="q-main">${thumb}<div><strong>${esc(why)}</strong><br><small>${esc(host)}</small></div></div>
      <div class="actions">
        <button class="btn small" data-action="q-retry" data-id="${esc(q.id)}">${esc(t('retry'))}</button>
        <button class="btn small" data-action="q-manual" data-id="${esc(q.id)}">${esc(t('addManually'))}</button>
        <button class="btn small ghost" data-action="q-remove" data-id="${esc(q.id)}">${esc(t('remove'))}</button>
      </div></div>`;
  }
  const msg = isConfigured() && navigator.onLine && !state.meta.dirty ? t(isPhoto ? 'readingPhoto' : 'importing') : t('importQueuedOffline');
  return `<div class="queue pending">
    <div class="q-main">${thumb}<div><span class="spinner"></span> ${esc(msg)}<br><small>${esc(host)}</small></div></div>
    <div class="actions"><button class="btn small ghost" data-action="q-remove" data-id="${esc(q.id)}">${esc(t('remove'))}</button></div></div>`;
}

function deleteRecipeUndoable(id) {
  const snap = { ...get('recipes', id) };
  remove('recipes', id); location.hash = '#/recipes'; changed();
  toast(t('recipeDeleted'), { undo: () => { upsert('recipes', snap); changed(); location.hash = `#/recipe/${encodeURIComponent(snap.id)}`; } });
}

function photoStrip() {
  const photos = ui.edit?.photos || [];
  return `${photos.map((p, i) => `<div class="shot">
      ${photoTag(p)}
      ${i === 0 ? `<span class="badge cover">${esc(t('cover'))}</span>` : `<button type="button" class="mini" data-action="photo-cover" data-i="${i}">${esc(t('makeCover'))}</button>`}
      <button type="button" class="mini x" data-action="photo-remove" data-i="${i}" aria-label="${esc(t('remove'))}">×</button>
    </div>`).join('')}
    <label class="shot add">
      <input type="file" accept="image/*" multiple id="photo-input" hidden>
      <span>＋<br>${esc(t('addPhoto'))}</span>
    </label>
    ${ui.edit?.busy ? `<div class="shot busy"><span class="spinner"></span></div>` : ''}`;
}

function refreshPhotoStrip() {
  const el = $('#photo-strip');
  if (!el) return;
  el.innerHTML = photoStrip();
  hydrate(el);
}

// ---------- shopping list: the same views, search and layout as Everyday (shoplist.js, depts.js) ----------

// The view: the device's own choice (Shops, A–Z, Newest, Oldest) or the shared one in prefs (Departments, Recipes, My order)
function hasShops() { return live('shops').length > 0; }
function listMode() { return currentMode({ local: state.settings.listModeLocal, shared: pref('listMode', 'dept'), hasShops: hasShops() }); }
function setListMode(mode) {
  const to = saveModeTarget(mode);
  saveSettings({ listModeLocal: to.local });
  if (to.shared) setPref('listMode', to.shared); // never shop / alpha / newest / oldest in the shared prefs
}

const GRIP = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="9" cy="6" r="1.4"/><circle cx="15" cy="6" r="1.4"/><circle cx="9" cy="12" r="1.4"/><circle cx="15" cy="12" r="1.4"/><circle cx="9" cy="18" r="1.4"/><circle cx="15" cy="18" r="1.4"/></svg>';
function grip(id, label) {
  return `<button type="button" class="drag-handle" id="${esc(id)}" aria-label="${esc(t('dragToMove', label))}" title="${esc(t('dragHint'))}">${GRIP}</button>`;
}

function shopNamesOf(i) { return itemShopIds(i).map((x) => shopById(x).name); }
function addedDay(i) {
  const ts = addedOf(i);
  if (!ts) return '';
  const d = new Date(ts); const today = new Date();
  const days = Math.round((new Date(today.getFullYear(), today.getMonth(), today.getDate()) - new Date(d.getFullYear(), d.getMonth(), d.getDate())) / 864e5);
  return days === 0 ? t('addedToday') : days === 1 ? t('addedYesterday') : d.toLocaleDateString(getLang(), { day: 'numeric', month: 'short' });
}

function recipeGroupLabel(k) { return k === '__pantry' ? `🔁 ${t('restock')}` : k === '__other' ? `🧺 ${t('otherItems')}` : `🍽 ${k}`; }

function deptOrder() { return byOrder(DEPT_IDS, pref('deptOrder', [])); }
function deptLabel(id) { return `${deptIcon(id)} ${t(`cat_${id}`)}`; }

/** Open items grouped as the list shows them: [[key, label, items, kind]] (kind 'all' = one unnamed group). */
function listGroups(open, mode = listMode()) {
  const groups = groupItems(open, mode, { deptOf, deptOrder: deptOrder(), recipeOrder: pref('recipeOrder', []), shops: shopsSorted(), lang: getLang() });
  return groups.map(({ key, kind, items }) => [key,
    kind === 'dept' ? deptLabel(key) : kind === 'recipe' ? recipeGroupLabel(key) : kind === 'shop' ? `🏪 ${shopById(key)?.name || ''}` : kind === 'anyShop' ? `🛒 ${t('anyShop')}` : '',
    items, kind]);
}

const SEARCH_ICO = '<svg class="search-ico" viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6.5"/><path d="m16 16 4.5 4.5"/></svg>';
const CLEAR_ICO = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 7l10 10M17 7 7 17"/></svg>';

// ---------- the shopping list (v35: built from the shared shoplist-ui.js, same as Everyday) ----------

function listLabels() {
  return {
    tick: (n) => t('tickItem', n), select: (n) => t('selectItem', n), open: t('itemEdit'), drag: (n) => t('dragToMove', n),
    runningLow: t('fromPantry'), all: t('selectAll'), none: t('selectNone'),
    views: t('listViews'), filters: t('filters'), shopFilter: t('onlyFromShop'), lowOnly: t('lowOnly'), mode: (m) => t(`listMode_${m}`),
    name: t('name'), quantity: t('quantity'), unit: t('unit'), department: t('department'), note: t('notes'),
    whereToBuy: `🏪 ${t('itemShops')}`, newShop: t('newShop'), newShopPh: t('newShopPh'), anyShopHint: t(hasShops() ? 'itemShopsHint' : 'itemShopsNoneYet'),
    less: t('fewerQty'), more: t('moreQty'), save: t('save'), delete: t('delete'), cancel: t('cancel'), inCart: (n) => t('inCartN', n),
  };
}
const LIST_FMT = { qty: (i) => (i.qty != null || i.unit ? qtyText(i.qty, i.unit) : ''), shopNames: (i) => itemWhere(i), addedDay: (i) => addedDay(i) };

// ---------- Everyday's planned trips (v45): read-only pref `trips`, written by Everyday ----------
// { id: 'trips', value: [{ id, date, start, minutes, shops: [shopId…] }] }; shops [] = the general run (items naming no shop).
function upcomingTrips() {
  const v = pref('trips', []);
  if (!Array.isArray(v)) return [];
  const td = todayStr(); const now = new Date(); const nowMin = now.getHours() * 60 + now.getMinutes();
  return v.filter((tr) => tr && tr.date && (tr.date > td || (tr.date === td && (tr.start ?? 0) + (tr.minutes || 0) > nowMin)))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : (a.start || 0) - (b.start || 0)));
}
// item id → its trip, worked out like Everyday does (assignItems over the open items)
function tripOfItems() {
  const trips = upcomingTrips();
  const map = new Map();
  if (!trips.length) return map;
  const open = live('shopping').filter((i) => !i.checked);
  const byShop = assignItems(open, shopsSorted()) || new Map();
  for (const tr of trips) {
    const list = (tr.shops || []).length ? (tr.shops || []).flatMap((sid) => byShop.get(sid) || []) : open.filter((i) => !itemShopIds(i).length);
    for (const i of list) if (!map.has(i.id)) map.set(i.id, tr);
  }
  return map;
}
function tripWhen(tr) {
  const td = todayStr();
  const tomorrow = new Date(); tomorrow.setDate(tomorrow.getDate() + 1);
  const tm = `${tomorrow.getFullYear()}-${String(tomorrow.getMonth() + 1).padStart(2, '0')}-${String(tomorrow.getDate()).padStart(2, '0')}`;
  const [y, m, d] = tr.date.split('-').map(Number);
  const day = tr.date === td ? t('tripToday') : tr.date === tm ? t('tripTomorrow') : new Date(y, m - 1, d).toLocaleDateString(getLang(), { weekday: 'long' });
  return `${day} ${hhmm(tr.start || 0)}`;
}
function tripShops(tr) { return (tr.shops || []).map((sid) => shopById(sid)?.name).filter(Boolean); }
// the meta line's "where": the trip when one is planned ("sabato 10:00 · Esselunga"), else the item's shops
function itemWhere(i) {
  const tr = ui.tripMap?.get(i.id);
  if (!tr) return shopNamesOf(i);
  const name = (tr.shops || []).length ? shopById(ui.tripShopOf?.get(i.id))?.name : '';
  return [`🛒 ${tripWhen(tr)}${name ? ` · ${name}` : ''}`];
}
function nextTripCard(open) {
  const tr = upcomingTrips()[0];
  if (!tr) return '';
  const n = open.filter((i) => ui.tripMap?.get(i.id) === tr).length;
  if (!n && !ui.tripOnly) return '';
  const shops = tripShops(tr);
  return `<button type="button" class="card trip-card${ui.tripOnly ? ' on' : ''}" data-action="trip-only" aria-pressed="${Boolean(ui.tripOnly)}">
    <span class="tc-ico" aria-hidden="true">🛒</span><span class="tc-main"><strong>${esc(t('nextTrip'))} · ${esc(tripWhen(tr))}</strong>
    <small>${esc([shops.join(', ') || t('tripAnyShop'), t('nThings', n)].join(' · '))}</small></span>
    <span class="tc-act">${esc(t(ui.tripOnly ? 'showAllItems' : 'showTrip'))}</span></button>`;
}
function listFilters() { return (ui.listFilters ||= { shop: '', low: false }); }

function viewList() {
  const items = live('shopping');
  const mode = listMode();
  const q = (ui.listQ || '').trim();
  const f = listFilters();
  if (f.shop && !shopById(f.shop)) f.shop = '';
  const nf = listFilterCount(f);
  const match = (i) => !q || itemMatches(i, q, shopNamesOf(i));
  const allOpen = items.filter((i) => !i.checked);
  ui.tripMap = tripOfItems();
  ui.tripShopOf = new Map();
  for (const [sid, list] of assignItems(allOpen, shopsSorted()) || []) for (const i of list) ui.tripShopOf.set(i.id, sid);
  const next = upcomingTrips()[0];
  if (ui.tripOnly && !next) ui.tripOnly = false;
  let open = filterItems(allOpen.filter(match), f, { shops: shopsSorted() });
  if (ui.tripOnly) open = open.filter((i) => ui.tripMap.get(i.id) === next);
  const done = items.filter((i) => i.checked && match(i)).sort(byItemOrder);
  const selecting = Boolean(ui.sel);
  // ⠿ only in "My order", or in the other views after ⋯ → Reorder
  const drag = DRAG_MODES.includes(mode) && !q && !nf && !selecting && (mode === 'plain' || Boolean(ui.reorder));
  const groups = listGroups(open, mode).map(([key, label, list, kind]) => ({ key, label, items: list, kind, extra: kind === 'shop' ? shopHead(key) : '' }));
  const opts = { labels: listLabels(), fmt: LIST_FMT, mode, drag, selecting, isSelected: (id) => Boolean(ui.sel?.has(id)) };
  const chips = [
    ...(f.shop ? [`<button type="button" class="chip on x" data-action="list-f-x" data-kind="shop">${esc(`🏪 ${shopById(f.shop)?.name || ''}`)} ✕</button>`] : []),
    ...(f.low ? [`<button type="button" class="chip on x" data-action="list-f-x" data-kind="low">${esc(t('lowOnly'))} ✕</button>`] : []),
  ];
  const wide = isWide();
  const panelOpen = listPanelOpen();
  const nothing = (q || nf) && !open.length && (wide || !done.length);
  return `
  <div class="title-row list-title">
    <h1>${esc(t('tabList'))}</h1>
    <button type="button" class="icon-btn" data-action="list-menu" aria-label="${esc(t('more'))}">⋯</button>
  </div>
  ${toolbarHtml({ filterAction: 'lp-toggle', count: nf, open: panelOpen, input: `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>
    <input type="search" id="shop-q" value="${esc(ui.listQ || '')}" placeholder="${esc(t('searchListPh'))}" autocomplete="off" enterkeyhint="search" aria-label="${esc(t('searchListPh'))}">
    ${q ? `<button type="button" class="search-clear" data-action="shop-q-clear" aria-label="${esc(t('clearSearch'))}">${CLEAR_ICO}</button>` : ''}` })}
  ${panelOpen ? '' : closedLine(chips, mode === 'dept' ? '' : t(`listMode_${mode}`), 'lp-toggle')}
  ${panelOpen && !wide ? listPanel() : ''}
  ${nextTripCard(allOpen)}
  ${state.meta.contractNewer ? `<p class="hint warn contract-note">${esc(t('contractNewer'))}</p>` : ''}
  ${ui.reorder && !selecting ? `<div class="reorder-bar"><span>${esc(t(GROUPED_MODES.includes(mode) ? 'dragHintGroups' : 'dragHintItems'))}</span><button type="button" class="btn small" data-action="reorder-done">${esc(t('done'))}</button></div>` : ''}
  ${selecting ? selBar(allOpen) : ''}
  ${nothing ? emptyState({ size: 'small', icon: 'search', title: t('noListMatch'), main: q ? { label: t('clearSearch'), action: 'shop-q-clear' } : null })
    : open.length ? listHtml(groups, opts) : (q || nf) ? ''
      : emptyState({ icon: 'check', tone: 'green', title: t('esListTitle'), text: t(done.length ? 'esListCartText' : 'esListText'), main: { label: t('esFromRecipe'), href: '#/recipes' } })}
  ${drag && mode === 'plain' && !ui.reorder ? `<p class="hint small">${esc(t('dragHintItems'))}</p>` : ''}
  ${!wide && (ui.cartOpen || q) && done.length ? `<h2 class="cart-h">${esc(t('inCart'))}</h2>${rowsHtml(done, { ...opts, drag: false, selecting: false })}<p class="hint small">${esc(t('putAwayExplain'))}</p>` : ''}
  ${wide ? '' : cartBarHtml({ labels: listLabels(), count: done.length, open: Boolean(ui.cartOpen), main: { label: `📦 ${t('putAway')}` } })}
  ${wide || selecting ? '' : fabHtml('qa-open', 'list', t('addHeading'), done.length ? 'up' : '')}`;
}

function openListMenu() {
  const mode = listMode();
  const done = live('shopping').filter((i) => i.checked).length;
  const open = live('shopping').filter((i) => !i.checked).length;
  const entries = [
    { id: 'share', label: `↗ ${t('share')}` },
    ...(open ? [{ id: 'select', label: `☑ ${t('selectMany')}` }] : []),
    ...(open && DRAG_MODES.includes(mode) && mode !== 'plain' ? [{ id: 'reorder', label: `⠿ ${t('reorder')}` }] : []),
    ...(done ? [{ id: 'clear', label: `🧹 ${t('clearChecked')}`, danger: true }] : []),
  ];
  openModal(`<h2>${esc(t('tabList'))}</h2>${menuHtml(entries)}<div class="button-row"><button class="btn ghost" value="cancel" formnovalidate>${esc(t('close'))}</button></div>`, () => {}, { sheet: true });
  modal.onclick = (e) => {
    const b = e.target.closest('[data-action="sl-menu-item"]');
    if (!b) return;
    modal.close();
    const v = b.dataset.value;
    if (v === 'share') shareList();
    if (v === 'select') { ui.sel = new Set(); ui.reorder = false; render(); }
    if (v === 'reorder') { ui.reorder = true; render(); }
    if (v === 'clear') clearChecked();
  };
}

function clearChecked() {
  const snaps = live('shopping').filter((x) => x.checked).map((x) => ({ ...x }));
  for (const i of snaps) remove('shopping', i.id);
  ui.cartOpen = false;
  changed();
  if (snaps.length) toast(t('itemsDeleted', snaps.length), { undo: () => { for (const x of snaps) upsert('shopping', x); changed(); } });
}

// After a drag: save the new order of the items, or of the groups.
function onSorted({ kind, group, keys }) {
  if (kind === 'edit-ings' || kind === 'edit-steps') { editSorted(kind, group, keys); return; }
  if (kind === 'items') {
    const open = live('shopping').filter((i) => !i.checked);
    const flat = listGroups(open).flatMap(([k, , list]) => (k === group ? keys.map((id) => list.find((i) => i.id === id)).filter(Boolean) : list));
    flat.forEach((i, n) => { if (i.order !== n) upsert('shopping', { ...i, order: n }, { silent: true }); });
    changed();
  } else if (kind === 'groups') {
    if (group === 'dept') setPref('deptOrder', reorderSubset(deptOrder(), keys));
    else if (group === 'shop') {
      // dragging shop groups reorders the shops (as in Everyday)
      const ids = reorderSubset(shopsSorted().map((x) => x.id), keys.filter((k) => k !== '__any'));
      ids.forEach((sid, n) => { const sh = shopById(sid); if (sh && sh.order !== n) upsert('shops', { ...sh, order: n }, { silent: true }); });
    } else if (group === 'recipe') {
      const saved = pref('recipeOrder', []);
      setPref('recipeOrder', reorderSubset(saved, keys).slice(-200));
    }
    changed();
  } else if (kind === 'shops-settings') {
    // the order of the shops is the user's preference (Everyday reads it too)
    keys.forEach((sid, n) => { const sh = shopById(sid); if (sh && sh.order !== n) upsert('shops', { ...sh, order: n }, { silent: true }); });
    changed();
    render();
  } else if (kind === 'dept-settings') {
    setPref('deptOrder', keys);
    changed();
    render();
  }
}

const singular = (s) => normalizeName(s).replace(/(?:es|s|e|i)$/, '');

function bestRowFor(productName, rows) {
  const words = (x) => normalizeName(x).split(' ').filter((w) => w.length >= 4);
  let best = -1, bestScore = 0;
  rows.forEach((r, i) => {
    if (r.barcode) return;
    let score = 0;
    if (sameFood(r.name, productName)) score = 3;
    else if (words(productName).some((w) => words(r.name).map(singular).includes(singular(w)))) score = 1;
    if (score > bestScore) { best = i; bestScore = score; }
  });
  return best;
}

async function putAwayScan() {
  const P = ui.putaway;
  if (!P) return;
  const code = await scanBarcode($('#scanner'), tt);
  if (!code || ui.putaway !== P) return;
  const rows = P.rows;
  let idx = rows.findIndex((r) => r.barcode === code);
  if (idx >= 0) {
    // the same product again = one more pack
    const r = rows[idx];
    const add = r.packQty ? convert(r.packQty, r.packUnit || '', r.unit || '') : (r.unit ? null : 1);
    if (add != null) r.qty = round((num(r.qty) || 0) + add);
    r.include = true;
  } else {
    const known = pantryByCode(code);
    if (known) idx = rows.findIndex((r) => !r.barcode && (r.pantryId === known.id || normalizeName(r.name) === normalizeName(known.name) || sameFood(r.name, known.name)));
    let product = null;
    if (!known && navigator.onLine) { try { product = await lookupProduct(code, getLang()); } catch { product = null; } }
    if (ui.putaway !== P) return;
    if (idx < 0 && product?.found) idx = bestRowFor(product.name, rows);
    if (idx >= 0) {
      const r = rows[idx];
      Object.assign(r, { barcode: code, include: true });
      if (known) r.pantryId = r.pantryId || known.id;
      if (product?.found) Object.assign(r, { brand: product.brand || '', packQty: product.qty, packUnit: product.unit, cat: product.cat || r.cat });
    } else {
      const name = known?.name || (product?.found ? product.name : t('productCode', code));
      rows.push({
        itemId: null, include: true, name, expires: '', barcode: code, pantryId: known?.id || null,
        qty: known?.packQty || (product?.found ? product.qty : 1), unit: known?.packUnit || (product?.found ? product.unit : '') || '',
        brand: product?.brand || known?.brand || '', packQty: product?.qty || known?.packQty, packUnit: product?.unit || known?.packUnit,
        cat: product?.cat || null, lookupPending: !known && !product?.found && !navigator.onLine, nameFromCode: !known && !product?.found,
      });
      idx = rows.length - 1;
    }
  }
  P.flash = idx;
  render();
  document.getElementById(`pa-expires-${idx}`)?.focus();
  toast(`🏷️ ${rows[idx].name}`);
}

function commitPutAway() {
  const P = ui.putaway;
  if (!P) return;
  let n = 0;
  for (const r of P.rows.filter((x) => x.include && x.name.trim())) {
    const isNew = !pantryTargetFor(r);
    const rec = kitchen.putAwayRow(r);
    // v50: the place you picked, and a new product keeps the shops it was bought at (an existing one keeps its own)
    const item = r.itemId ? get('shopping', r.itemId) : null;
    const extra = {};
    if (r.place && PLACES.includes(r.place) && r.place !== rec.place) extra.place = r.place;
    if (isNew && item && Array.isArray(item.shops) && item.shops.length && !(rec.shops || []).length) extra.shops = [...item.shops];
    if (Object.keys(extra).length) upsert('pantry', { ...get('pantry', rec.id), ...extra }, { silent: true });
    if (r.itemId) remove('shopping', r.itemId);
    n++;
  }
  if (P.receiptId) remove('queue', P.receiptId); // the receipt is done with
  ui.putaway = null;
  ensureLowItems();
  location.hash = '#/pantry';
  changed();
  toast(t('putAwayDone', n));
}

// The department of a list item: its own `cat`, else the shared rules (depts.js; household and personal care too)
function shopCat(i) { return deptOf(i); }
function groupByDept(items, catOf) {
  const groups = new Map(deptOrder().map((c) => [c, []]));
  for (const i of items) groups.get(catOf(i)).push(i);
  return [...groups.entries()].filter(([, list]) => list.length);
}

// ---------- putting the shopping away ----------

const pantryTargetFor = (row) => kitchen.pantryTarget(row);

function startPutAway() {
  const rows = live('shopping').filter((i) => i.checked).map((i) => {
    const row = { itemId: i.id, include: true, name: i.name, qty: i.qty, unit: i.unit || '', expires: '', pantryId: i.pantryId || null, stocked: Boolean(i.stocked), ...foodFields(i.name, i) };
    if (row.qty == null) {
      const tg = pantryTargetFor(row);
      if (tg?.packQty) { row.qty = tg.packQty; row.unit = tg.packUnit || ''; } else { row.qty = 1; row.unit = tg?.unit || ''; }
    }
    return row;
  });
  ui.putaway = { rows, flash: -1 };
  location.hash = '#/putaway';
}

function viewPutAway() {
  const P = ui.putaway;
  if (!P) return `<a class="back" href="#/list">← ${esc(t('tabList'))}</a><p class="empty">${esc(t('putAwayEmpty'))}</p>`;
  const n = P.rows.filter((r) => r.include).length;
  const back = P.receiptId ? '#/pantry' : '#/list';
  return `
  <a class="back" href="${back}">← ${esc(t(P.receiptId ? 'tabPantry' : 'tabList'))}</a>
  <h1>📦 ${esc(t('putAway'))}</h1>
  <p class="hint">${esc(t(P.receiptId ? 'receiptPutAwayHint' : 'putAwayHint'))}</p>
  <button class="btn scan-btn" type="button" data-action="pa-scan">
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7V5a1 1 0 0 1 1-1h2M17 4h2a1 1 0 0 1 1 1v2M20 17v2a1 1 0 0 1-1 1h-2M7 20H5a1 1 0 0 1-1-1v-2M7 8v8M10 8v8M12.5 8v8M15 8v8M17 8v8"/></svg>
    ${esc(t('putAwayScan'))}</button>
  <form id="putaway-form">
    <ul class="putaway">${P.rows.map((r, i) => {
      const tg = pantryTargetFor(r);
      const where = tg ? t('addsTo', tg.name, qtyText(num(tg.qty) || 0, tg.unit) || '0') : t('newIn', deptLabel(deptOf({ name: r.name, cat: r.cat })));
      return `<li class="${i === P.flash ? 'flash' : ''} ${r.include ? '' : 'off'}">
        <input type="checkbox" class="pa-inc" id="pa-include-${i}" data-pa="include" data-i="${i}" ${r.include ? 'checked' : ''} aria-label="${esc(r.name)}">
        <div class="pa-main">
          <input class="pa-name" id="pa-name-${i}" data-pa="name" data-i="${i}" value="${esc(r.name)}" aria-label="${esc(t('name'))}">
          <div class="pa-fields">
            <input class="pa-qty" id="pa-qty-${i}" data-pa="qty" data-i="${i}" inputmode="decimal" value="${esc(r.qty ?? '')}" aria-label="${esc(t('quantity'))}">
            <select id="pa-unit-${i}" data-pa="unit" data-i="${i}" aria-label="${esc(t('unit'))}">${UNITS.map((u) => `<option value="${u}" ${u === (r.unit || '') ? 'selected' : ''}>${esc(unitOptionLabel(u))}</option>`).join('')}</select>
            <label class="pa-exp"><span>${esc(t('expires'))}</span><input type="date" id="pa-expires-${i}" data-pa="expires" data-i="${i}" value="${esc(r.expires || '')}"></label>
            <select class="pa-place" id="pa-place-${i}" data-pa="place" data-i="${i}" aria-label="${esc(t('placeLabel'))}">${(() => { const cur = r.place || (tg ? placeOf(tg) : guessPlace({ name: r.name, cat: r.cat })); return PLACES.map((k) => `<option value="${k}" ${k === cur ? 'selected' : ''}>${esc(placeName(k))}</option>`).join(''); })()}</select>
          </div>
          <small>→ ${esc(where)}${r.barcode ? ` · 🏷️ ${esc(r.brand || r.barcode)}` : ''}${r.stocked ? ` · ${esc(t('alreadyCounted'))}` : ''}${P.receiptId && r.itemId ? ` · ${esc(t('offTheList'))}` : ''}${r.raw ? ` · <span class="pa-raw">${esc(r.raw)}</span>` : ''}</small>
        </div>
      </li>`;
    }).join('')}</ul>
    <div class="button-row">
      <button class="btn primary" ${n ? '' : 'disabled'}>📦 ${esc(t('putAwayConfirm', n))}</button>
      <a class="btn" href="${back}">${esc(t('cancel'))}</a>
    </div>
  </form>`;
}

function levelSeg(p) {
  const cur = levelOf(p);
  return `<div class="lvl-seg" role="group" aria-label="${esc(t('levelLabel'))}">${LEVELS.map((l) => `<button type="button" class="lvl lvl-${l} ${l === cur ? 'on' : ''}" data-action="p-level" data-id="${esc(p.id)}" data-value="${l}" aria-pressed="${l === cur}">${esc(t(`level_${l}`))}</button>`).join('')}</div>`;
}

function pantryRow(p, { mode = 'dept' } = {}) {
  const level = isLevel(p);
  const low = !level && lowInfo(p);
  const st = expiryState(p, remindDefault());
  const d = daysUntil(p.expires);
  let exp = '';
  if (st === 'expired' || st === 'soon') exp = ` <span class="badge ${st === 'expired' ? 'bad' : 'warn'}">${esc(expiryText(d))}</span>`;
  else if (st === 'ok') exp = ` <small class="exp">${esc(t('expiresOn', shortDate(p.expires)))}</small>`;
  const out = !atHome(p);
  const lowCls = level ? levelOf(p) !== 'ok' : Boolean(low) || out;
  // staples show their level as the control itself; no badge needed
  const listed = lowState(p) && kitchen.onList(p);
  const badge = (level ? '' : out ? ` <span class="badge bad">${esc(t('outOfStock'))}</span>` : low ? ` <span class="badge warn">${esc(t('low'))}</span>` : '')
    + (listed ? ` <span class="badge listed">🛒 ${esc(t('lowInList'))}</span>` : '');
  return `<li class="${lowCls ? 'low' : ''} ${level ? 'staple' : ''} ${st === 'expired' ? 'expired' : ''}">
    <button class="name" data-action="p-edit" data-id="${esc(p.id)}">${mode !== 'dept' ? `<span class="p-dept" title="${esc(t(`cat_${deptOf(p)}`))}">${deptIcon(deptOf(p))}</span> ` : ''}${esc(p.name)}${p.brand ? ` <small>${esc(p.brand)}</small>` : ''}${p.lookupPending ? ' <span class="spinner"></span>' : ''}${badge}${exp}${pantryPlace() === 'all' && mode !== 'expiry' ? ` <small class="p-place">${esc(placeName(placeOf(p)))}</small>` : ''}${mode === 'newest' && pAddedOf(p) ? ` <small>＋ ${esc(addedDay(p))}</small>` : ''}</button>
    ${level ? levelSeg(p) : `<div class="stepper">
      <button class="round" data-action="p-dec" data-id="${esc(p.id)}" aria-label="−">−</button>
      <span class="q">${esc(qtyText(num(p.qty) || 0, p.unit) || '0')}</span>
      <button class="round" data-action="p-inc" data-id="${esc(p.id)}" aria-label="+">+</button>
    </div>`}</li>`;
}

// D2: products with no expiry date and no threshold could be staples; the app suggests it once
function stapleCandidates() { return live('pantry').filter((p) => !p.track && !p.expires && num(p.min) == null); }
function staplesCard() {
  if (pref('staplesAsked')) return '';
  const n = stapleCandidates().length;
  if (!n) return '';
  return `<div class="card staples-card">
    <p><strong>🫙 ${esc(t('staplesTitle'))}</strong><br>${esc(t('staplesText', n))}</p>
    <div class="button-row"><button type="button" class="btn primary small" data-action="staples-pick" data-value="suggest">${esc(t('staplesChoose'))}</button><button type="button" class="btn ghost small" data-action="staples-no">${esc(t('noThanks'))}</button></div>
  </div>`;
}

// Choose which products are counted as C'è / Poca / Finita. From the suggestion: only the candidates, all ticked.
function openStaplesPicker(fromSuggestion) {
  const list = (fromSuggestion ? stapleCandidates() : live('pantry')).sort(pByName);
  if (!list.length) { toast(t('pantryEmpty')); return; }
  const on = (p) => (fromSuggestion ? true : isLevel(p));
  openModal(`
    <h2>🫙 ${esc(t('staplesPickTitle'))}</h2>
    <p class="hint small">${esc(t('staplesPickHint'))}</p>
    <ul class="pick-list staples-pick">${list.map((p) => `<li><label class="check"><input type="checkbox" name="staple" value="${esc(p.id)}" ${on(p) ? 'checked' : ''}> ${deptIcon(deptOf(p))} ${esc(p.name)} <small>${esc(isLevel(p) ? t(`level_${levelOf(p)}`) : qtyText(num(p.qty) || 0, p.unit) || '0')}</small></label></li>`).join('')}</ul>
    <div class="button-row">
      <button class="btn primary" value="ok">${esc(t('save'))}</button>
      <button class="btn ghost" value="cancel" formnovalidate>${esc(t('cancel'))}</button>
    </div>`, (form) => {
    const picked = new Set([...form.querySelectorAll('input[name=staple]:checked')].map((x) => x.value));
    let n = 0;
    for (const p of list) {
      const want = picked.has(p.id);
      if (want === isLevel(p)) continue;
      upsert('pantry', setTrack(p, want ? 'level' : 'qty'), { silent: true });
      n++;
    }
    if (!pref('staplesAsked')) setPref('staplesAsked', Date.now());
    ensureLowItems();
    changed();
    if (n) toast(t('staplesSaved', picked.size));
  }, { sheet: true });
}

// Switching how a product is counted: level from what's there now; back to a quantity, 0 if it had run out
function setTrack(p, track) {
  if (track === 'level') return { ...p, track: 'level', level: atHome(p) ? 'ok' : 'out' };
  return { ...p, track: 'qty', qty: levelOf(p) === 'out' ? 0 : num(p.qty) ?? 0 };
}

function setLevel(p, level) {
  if (!p || levelOf(p) === level) return;
  if (!pRankHold.has(p.id)) pRankHold.set(p.id, pStockRank(p));
  upsert('pantry', { ...p, level }, { silent: true });
  ensureLowItems();
  changed();
}

function openPantryMenu() {
  const entries = [
    { id: 'receipt', label: `🧾 ${t('receiptRead')}` },
    { id: 'staples', label: `🫙 ${t('staplesPickTitle')}` },
    { id: 'settings', label: `⚙ ${t('setPage_pantry')}` },
  ];
  openModal(`<h2>${esc(t('tabPantry'))}</h2>${menuHtml(entries)}<div class="button-row"><button class="btn ghost" value="cancel" formnovalidate>${esc(t('close'))}</button></div>`, () => {}, { sheet: true });
  modal.onclick = (e) => {
    const b = e.target.closest('[data-action="sl-menu-item"]');
    if (!b) return;
    modal.close();
    const v = b.dataset.value;
    if (v === 'receipt') setTimeout(openReceiptCapture, 0);
    if (v === 'staples') setTimeout(() => openStaplesPicker(false), 0);
    if (v === 'settings') location.hash = '#/settings/pantry';
  };
}

// ---------- pantry: laid out like the shopping list (search, ⇅ views, filters) ----------

const PANTRY_MODES = ['dept', 'expiry', 'stock', 'alpha', 'newest'];
const PANTRY_FILTERS = ['expiring', 'expired', 'low', 'out'];
function pantryMode() { const m = state.settings.pantryMode; return PANTRY_MODES.includes(m) ? m : 'dept'; } // per device
const pIsOut = (p) => !atHome(p);
const pIsLow = (p) => !pIsOut(p) && Boolean(lowInfo(p));
function pExpiry(p) { return expiryState(p, remindDefault()); }
const PANTRY_TEST = {
  expiring: (p) => ['soon', 'expired'].includes(pExpiry(p)),
  expired: (p) => pExpiry(p) === 'expired',
  low: (p) => pIsLow(p) || pIsOut(p),
  out: pIsOut,
};
// out first, then running low, then the rest; by name inside
// v50: where a product is kept. Missing `place` = not chosen yet: shown as a guess, never written back.
const PLACES = ['shelf', 'fridge', 'freezer', 'home', 'baby']; // v53: home = Casa e pulizia; v54: baby = Bambino
const FROZEN_WORDS = /surgel|frozen|tiefk[üu]hl|gelato|ghiaccioli/i;
// v54: where each department goes when a product has no place of its own (shared pref `deptPlaces`, editable in
// Settings → Reparti and from a place's page); missing departments use these defaults
const DEPT_PLACE_DEFAULT = { meatfish: 'fridge', dairy: 'fridge', frozen: 'freezer', household: 'home', care: 'home', baby: 'baby' };
function deptPlace(d) { const v = (pref('deptPlaces', {}) || {})[d]; return PLACES.includes(v) ? v : (DEPT_PLACE_DEFAULT[d] || 'shelf'); }
function guessPlace(p) {
  let d = deptOf(p);
  if (d !== 'frozen' && !NONFOOD.includes(d) && FROZEN_WORDS.test(p.name || '')) d = 'frozen';
  return deptPlace(d);
}
function placeOf(p) { return PLACES.includes(p.place) ? p.place : guessPlace(p); }
// v54: places as tabs, like Everyday's Viste (shared pref `places`: { order, hidden, names })
function placesPref() { const v = pref('places', {}); return v && typeof v === 'object' ? v : {}; }
function placeOrder() { const o = (placesPref().order || []).filter((x) => PLACES.includes(x)); return [...new Set([...o, ...PLACES])]; }
function placeHidden(id) { return (placesPref().hidden || []).includes(id); }
function visiblePlaces() { return placeOrder().filter((id) => !placeHidden(id)); }
function placeName(id) { const n = (placesPref().names || {})[id]; return (typeof n === 'string' && n.trim()) || t(`place_${id}`); }
function savePlaces(patch) { setPref('places', { ...placesPref(), ...patch }); changed(); }
// ✎ Posti: which places are tabs, their order, their names (one sheet, redrawn after every change)
function wireSheet() { modal.onclick = (e) => { if (e.target === modal) { modal.close(); return; } onViewClick(e); }; modal.onchange = onViewChange; }
function openPlacesEditor() {
  const order = placeOrder();
  openModal(`
    <h2>✎ ${esc(t('placesTitle'))}</h2>
    <p class="hint small">${esc(t('placesHint'))}</p>
    <ul class="pl-edit">
      <li class="pl-row fixed"><span class="pl-fixed" aria-hidden="true">✓</span><span class="pl-name">${esc(t('place_all'))}</span><small>${esc(t('alwaysFirst'))}</small></li>
      ${order.map((id, i) => `<li class="pl-row" data-id="${id}">
        <label class="pl-show"><input type="checkbox" data-action="pl-show" data-id="${id}" ${placeHidden(id) ? '' : 'checked'}><span class="pl-name">${esc(placeName(id))}</span></label>
        <button type="button" class="icon-btn" data-action="pl-up" data-id="${id}" ${i ? '' : 'disabled'} aria-label="${esc(t('moveUpName', placeName(id)))}">▲</button>
        <button type="button" class="icon-btn" data-action="pl-down" data-id="${id}" ${i < order.length - 1 ? '' : 'disabled'} aria-label="${esc(t('moveDownName', placeName(id)))}">▼</button>
        <button type="button" class="icon-btn" data-action="pl-more" data-id="${id}" aria-label="${esc(t('placeOpen', placeName(id)))}">⋯</button>
      </li>`).join('')}
    </ul>
    <div class="button-row"><button class="btn primary" value="ok">${esc(t('done'))}</button></div>`, () => {}, { sheet: true });
  wireSheet();
}
function movePlace(id, d) {
  const o = placeOrder(); const i = o.indexOf(id); const j = i + d;
  if (i < 0 || j < 0 || j >= o.length) return;
  [o[i], o[j]] = [o[j], o[i]];
  savePlaces({ order: o });
}
// one place: its name and the departments that land there
function openPlacePage(id) {
  const here = deptOrder().filter((d) => deptPlace(d) === id);
  const names = placesPref().names || {};
  openModal(`
    <h2>${esc(placeName(id))}</h2>
    <label>${esc(t('nameLabel'))}<input name="placeName" value="${esc(names[id] || '')}" placeholder="${esc(t(`place_${id}`))}" autocomplete="off"></label>
    <div class="field-label">${esc(t('placeDeptsHere'))}</div>
    <div class="f-chips pl-depts">${here.map((d) => `<button type="button" class="chip on" data-action="dept-open" data-value="${d}" data-back="${id}">${deptIcon(d)} ${esc(t(`cat_${d}`))}</button>`).join('')}
      <button type="button" class="chip add" data-action="pl-add-dept" data-id="${id}">+ ${esc(t('deptOne'))}</button></div>
    ${here.length ? '' : `<p class="hint small">${esc(t('placeNoDepts'))}</p>`}
    <p class="hint small">${esc(t('placeDeptsHint'))}</p>
    <div class="button-row">
      <button class="btn primary" value="ok">${esc(t('save'))}</button>
      <button type="button" class="btn" data-action="pl-reset" data-id="${id}">${esc(t('restore'))}</button>
      <button type="button" class="btn ghost" data-action="places-edit">${esc(t('back'))}</button>
    </div>`, (form) => {
    const v = form.elements.placeName.value.trim();
    const n = { ...(placesPref().names || {}) };
    if (v && v !== t(`place_${id}`)) n[id] = v; else delete n[id];
    savePlaces({ names: n });
    setTimeout(openPlacesEditor, 0);
  }, { sheet: true });
  wireSheet();
}
function openPlaceAddDept(id) {
  const others = deptOrder().filter((d) => deptPlace(d) !== id);
  openModal(`
    <h2>${esc(t('placeAddDept', placeName(id)))}</h2>
    <ul class="pick-list">${others.map((d) => `<li><button type="button" class="pl-take" data-action="pl-take" data-value="${d}" data-id="${id}">${deptIcon(d)} ${esc(t(`cat_${d}`))} <small>${esc(t('nowIn', placeName(deptPlace(d))))}</small></button></li>`).join('')}</ul>
    <div class="button-row"><button type="button" class="btn ghost" data-action="pl-more" data-id="${id}">${esc(t('back'))}</button></div>`, () => {}, { sheet: true });
  wireSheet();
}
function setDeptPlace(d, place) {
  const m = { ...(pref('deptPlaces', {}) || {}) };
  if (place === (DEPT_PLACE_DEFAULT[d] || 'shelf')) delete m[d]; else m[d] = place;
  setPref('deptPlaces', m);
  changed();
}
function pantryCountIn(d) { return live('pantry').filter((p) => deptOf(p) === d).length; }
// the department panel: one home, opened from Settings → Reparti and from a place's page
function openDeptSheet(d, back) {
  const cur = deptPlace(d);
  openModal(`
    <h2>${deptIcon(d)} ${esc(t(`cat_${d}`))}</h2>
    <div class="field-label">${esc(t('deptGoesTo'))}</div>
    <div class="dept-places" role="radiogroup" aria-label="${esc(t('deptGoesTo'))}">${PLACES.map((k) => `<button type="button" role="radio" aria-checked="${k === cur}" class="chip ${k === cur ? 'on' : ''}" data-action="dept-place" data-value="${d}" data-place="${k}" data-back="${esc(back || '')}">${esc(placeName(k))}</button>`).join('')}</div>
    <p class="hint small">${esc(t('deptPlaceHint'))}</p>
    <div class="button-row">${back
      ? `<button type="button" class="btn primary" data-action="pl-more" data-id="${esc(back)}">${esc(t('done'))}</button>`
      : `<button class="btn primary" value="ok">${esc(t('done'))}</button>`}</div>`, () => {}, { sheet: true });
  wireSheet();
}
function deptSettings() {
  const custom = pref('deptOrder', []).length > 0;
  return `
  <p class="hint">${esc(t('deptsHint'))}</p>
  <ul class="dept-order dept-rows" data-sortable="dept-settings">${deptOrder().map((c) => { const n = pantryCountIn(c); return `<li data-sort-key="${esc(c)}">${grip(`d-${c}`, t(`cat_${c}`))}<button type="button" class="dept-row" data-action="dept-open" data-value="${c}"><span>${esc(deptLabel(c))}</span><small>${esc(t('deptRowSub', placeName(deptPlace(c)), n))}</small></button></li>`; }).join('')}</ul>
  <p class="hint small">${esc(t('deptOrderHint'))}</p>
  ${custom ? `<button type="button" class="btn small ghost" data-action="dept-reset">↺ ${esc(t('resetOrder'))}</button>` : ''}`;
}
function pantryPlace() { const v = state.settings.pantryPlace; return visiblePlaces().includes(v) ? v : 'all'; } // per device
const pStockRank = (p) => (pIsOut(p) ? 0 : pIsLow(p) ? 1 : 2);
// v49: a product whose level was just changed keeps its place in the list (no jump under the finger);
// the order catches up when you leave Dispensa, change the view or search.
const pRankHold = new Map();
const pSortRank = (p) => (pRankHold.has(p.id) ? pRankHold.get(p.id) : pStockRank(p));
const pAddedOf = (p) => p.addedAt || p.createdAt || 0;
const pByName = (a, b) => normalizeName(a.name).localeCompare(normalizeName(b.name), getLang());

/** [[key, label, items]]; key 'all' = one list without a header */
function pantryGroups(items, mode) {
  if (mode === 'alpha') return [['all', '', [...items].sort(pByName)]];
  // older products have no date: last (not "last changed", which moves with every −/+)
  if (mode === 'newest') return [['all', '', [...items].sort((a, b) => pAddedOf(b) - pAddedOf(a) || pByName(a, b))]];
  if (mode === 'stock') {
    const g = [['out', `🔴 ${t('pGroupOut')}`, items.filter(pIsOut)], ['low', `🟠 ${t('pGroupLow')}`, items.filter(pIsLow)], ['ok', `🟢 ${t('pGroupOk')}`, items.filter((p) => !pIsOut(p) && !pIsLow(p))]];
    return g.filter(([, , l]) => l.length).map(([k, label, l]) => [k, label, l.sort(pByName)]);
  }
  if (mode === 'expiry') {
    const byDate = (a, b) => daysUntil(a.expires) - daysUntil(b.expires) || pByName(a, b);
    const g = [
      ['expired', `⚠️ ${t('pGroupExpired')}`, items.filter((p) => pExpiry(p) === 'expired').sort(byDate)],
      ['soon', `⏰ ${t('pGroupSoon')}`, items.filter((p) => pExpiry(p) === 'soon').sort(byDate)],
      ['later', `📅 ${t('pGroupLater')}`, items.filter((p) => pExpiry(p) === 'ok').sort(byDate)],
      ['none', `∞ ${t('pGroupNoDate')}`, items.filter((p) => !p.expires).sort(pByName)],
    ];
    return g.filter(([, , l]) => l.length);
  }
  return groupByDept(items, deptOf).map(([c, l]) => [c, `${deptIcon(c)} ${t(`cat_${c}`)}`, l.sort((a, b) => pSortRank(a) - pSortRank(b) || pByName(a, b))]);
}

function viewPantry() {
  const every = live('pantry');
  const place = pantryPlace();
  const all = place === 'all' ? every : every.filter((p) => placeOf(p) === place);
  const mode = pantryMode();
  const q = (ui.pantryQ || '').trim();
  const fs = pantryFilters();
  const wide = isWide();
  const panelOpen = pantryPanelOpen();
  const items = all.filter((p) => pantryMatchQ(p, q) && (!fs.length || fs.some((f) => PANTRY_TEST[f](p))));
  const groups = pantryGroups(items, mode);
  const counts = (list) => ({ out: list.filter(pIsOut).length, low: list.filter(pIsLow).length });
  // department shortcuts and the "expiring" box only on the plain departments view
  const plain = mode === 'dept' && !q && !fs.length;
  const expiring = plain ? expiringItems().map((x) => x.p).filter((p) => place === 'all' || placeOf(p) === place) : [];
  const chips = fs.map((f) => `<button type="button" class="chip on x" data-action="p-filter" data-value="${f}" aria-label="${esc(t('removeFilter', t(`pFilter_${f}`)))}">${esc(t(`pFilter_${f}`))} ✕</button>`);
  const head = ([k, label, list]) => {
    const n = mode === 'dept' ? counts(list) : { out: 0, low: 0 };
    return `<h3 class="dept-h"><span>${esc(label)}</span>${n.out ? `<span class="badge bad">${esc(t('deptOut', n.out))}</span>` : ''}${n.low ? `<span class="badge warn">${esc(t('deptLow', n.low))}</span>` : ''}<small>${list.length}</small></h3>`;
  };
  const ul = (list) => `<ul class="list pantry">${list.map((p) => pantryRow(p, { mode })).join('')}</ul>`;
  const body = groups.length === 1 && groups[0][0] === 'all'
    ? ul(groups[0][2])
    : `<div class="p-body">${groups.map((g) => `<section class="dept-sec" ${mode === 'dept' ? `id="dept-${esc(g[0])}"` : ''}>${head(g)}${ul(g[2])}</section>`).join('')}</div>`;
  return `
  <div class="title-row pantry-title">
    <h1>${esc(t('tabPantry'))}</h1>
    <button type="button" class="icon-btn" data-action="pantry-menu" aria-label="${esc(t('more'))}">⋯</button>
  </div>
  ${every.length ? `<div class="seg place-tabs p-places" role="tablist" aria-label="${esc(t('placeLabel'))}">${['all', ...visiblePlaces()].map((k) => `<button type="button" role="tab" class="seg-btn ${k === place ? 'on' : ''}" aria-selected="${k === place}" data-action="p-place" data-value="${k}"><span class="pt-name">${esc(k === 'all' ? t('place_all') : placeName(k))}</span> <small>${k === 'all' ? every.length : every.filter((p) => placeOf(p) === k).length}</small></button>`).join('')}<button type="button" class="seg-btn pt-edit" data-action="places-edit"><span aria-hidden="true">✎</span> ${esc(t('placesTitle'))}</button></div>` : ''}
  ${every.length ? `
  ${toolbarHtml({ filterAction: 'pp-toggle', count: fs.length, open: panelOpen, input: `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>
    <input type="search" id="pantry-q" value="${esc(ui.pantryQ || '')}" placeholder="${esc(t('searchPantryPh'))}" autocomplete="off" enterkeyhint="search" aria-label="${esc(t('searchPantryPh'))}">
    ${q ? `<button type="button" class="search-clear" data-action="pantry-q-clear" aria-label="${esc(t('clearSearch'))}">${CLEAR_ICO}</button>` : ''}` })}
  ${panelOpen ? '' : closedLine(chips, mode === 'dept' ? '' : t(`pMode_${mode}`), 'pp-toggle')}
  ${panelOpen && !wide ? pantryPanel() : ''}` : ''}
  ${receiptCards()}
  ${lowCard()}
  ${plain ? staplesCard() : ''}
  ${plain && groups.length > 1 ? `<div class="dept-overview">${groups.map(([c, , list]) => {
    const n = counts(list);
    return `<button type="button" class="dept-chip ${n.out ? 'bad' : n.low ? 'warn' : ''}" data-action="dept-jump" data-value="${c}">${deptIcon(c)} ${esc(t(`cat_${c}`))} <small>${list.length}</small>${n.out + n.low ? ` <b>${n.out + n.low}</b>` : ''}</button>`;
  }).join('')}</div>` : ''}
  ${expiring.length ? `<h2>${esc(t('expiringTitle'))}</h2><ul class="list pantry expiring">${expiring.map((p) => pantryRow(p, { mode: 'expiry' })).join('')}</ul>` : ''}
  ${!every.length ? emptyPantry()
    : !all.length ? emptyState({ size: 'small', icon: 'search', title: t('placeEmptyAny', placeName(place)), main: { label: t('showAll'), action: 'p-place', data: { value: 'all' } } })
    : !items.length ? emptyState({ size: 'small', icon: 'search', title: t(q ? 'noPantryMatch' : 'noPantryFilter'),
      main: q ? { label: t('clearSearch'), action: 'pantry-q-clear' } : fs.length ? { label: t('showAll'), action: 'p-filter-clear' } : null })
      : body}
  ${wide ? '' : fabHtml('qa-open', 'pantry', t('addHeading'))}`;
}

// Connected = a token that worked. The token itself is never put back on screen.
function isConnected() {
  const s = state.settings;
  if (serverOn()) return true;
  if (!isConfigured()) return false;
  if (['auth', 'forbidden', 'notfound'].includes(state.meta.lastError)) return false;
  return s.verified === true || Boolean(state.meta.lastSync);
}

// Where the data is kept, for showing it.
const homeName = () => (serverOn() ? serverName() : `${state.settings.owner}/${state.settings.repo}`);

function maskToken(tk) {
  const v = String(tk || '');
  if (!v) return '';
  return `${v.slice(0, Math.min(v.indexOf('_', 7) > 0 ? v.indexOf('_', 7) + 1 : 4, 12))}••••••${v.slice(-4)}`;
}

function fmtBytes(n) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10240 ? 1 : 0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

// How big each data file on GitHub is (from the last sync): shows when imported books make recipes.json heavy.
function fileSizesBlock() {
  const sizes = state.meta.fileSizes;
  if (!sizes || !Object.keys(sizes).length) return '';
  const rows = Object.entries(sizes).sort((a, b) => b[1] - a[1]);
  const total = rows.reduce((n, [, v]) => n + v, 0);
  return `<details class="file-sizes"><summary>${esc(t('dataSize'))}: ${esc(fmtBytes(total))}</summary>
    <ul>${rows.map(([p, v]) => `<li><code>${esc(p)}</code> <span>${esc(fmtBytes(v))}</span></li>`).join('')}</ul></details>`;
}

// ---------- settings (v37): an index and one page per topic ----------

const SETTINGS_PAGES = ['sync', 'list', 'depts', 'pantry', 'recipes', 'foods', 'language', 'backup', 'guide'];
const SETTINGS_ICON = { sync: '🔗', list: '🛒', pantry: '🫙', recipes: '📒', foods: '🥕', language: '🌐', backup: '💾', guide: '📖', depts: '🏷️' };
// v52 (Everyday's handover, v62): a page that would hold several topics is a list of rows, each opening its own page
const SETTINGS_SUBS = { list: ['view', 'shops'], pantry: ['remind', 'low', 'staples'], recipes: ['people', 'tags', 'online'] };
const SUB_ICON = { view: '⇅', shops: '🏪', remind: '🔔', low: '🛒', staples: '🧂', people: '👥', tags: '🏷️', online: '🌐' };

function subSummary(page, sub) {
  switch (`${page}/${sub}`) {
    case 'list/view': return t(`listMode_${listMode()}`);
    case 'list/shops': return t('nShops', shopsSorted().length);
    case 'pantry/remind': return `${t('remindDaysShort', remindDefault())} · ${t(pushOn() ? 'notifyOnShort' : 'notifyOffShort')}`;
    case 'pantry/low': return t(`lowMode_${lowNow()}`);
    case 'pantry/staples': { const n = live('pantry').filter(isLevel).length; return n ? t('staplesSaved', n) : t('staplesNone'); }
    case 'recipes/people': return globalPeople() ? t('people', globalPeople()) : t('peopleAsRecipe');
    case 'recipes/tags': { const { own } = tagCounts(); return t('tagsSummary', autoTagIds().filter((id) => (tagDef(id) || {}).enabled !== false).length, own.size); }
    case 'recipes/online': {
      const src = onlineSources();
      const on = [pref('autoPhotos', true) !== false ? t('photosAutoShort') : '', src.mealdb ? 'TheMealDB' : '', src.github ? t('srcSites') : ''].filter(Boolean);
      return on.length ? on.join(' · ') : t('onlineOffShort');
    }
    default: return '';
  }
}

function settingsSummary(page) {
  const s = state.settings;
  switch (page) {
    case 'sync': return isConnected() ? homeName() : t('st_local');
    case 'list': return `${t(`listMode_${listMode()}`)} · ${t('nShops', shopsSorted().length)}`;
    case 'pantry': return `${t(pushOn() ? 'notifyOnShort' : 'notifyOffShort')} · ${t('remindDaysShort', remindDefault())}`;
    case 'recipes': return t('recipesSettingsSummary');
    case 'depts': return `${t('nDepts', DEPT_IDS.length)} · ${t(pref('deptOrder', []).length ? 'orderCustom' : 'orderStandard')}`;
    case 'foods': { const n = unknownFoodNames().length; return n ? t('foodsUnknownN', n) : t('foodsAllKnown'); }
    case 'language': return `${LANGS[getLang()]} · ${t(`theme_${themeChoice()}`)} · ${t(`accent_${accentChoice()}`)}`;
    case 'backup': return t('exportData');
    case 'guide': return t('guideSummary');
    default: return '';
  }
}

function viewSettings(page, sub) {
  if (page === 'guide') { location.replace(guideHref()); return ''; } // v49: the guide is its own page (guide-<lang>.html)
  if (page === 'look') { location.replace('#/settings/language'); return ''; } // v51's page, now part of Lingua e aspetto
  if (!SETTINGS_PAGES.includes(page)) return settingsIndex();
  const subs = SETTINGS_SUBS[page];
  if (subs && subs.includes(sub)) {
    const back = `<a class="back" href="#/settings/${page}">← ${esc(t(`setPage_${page}`))}</a>`;
    return `${back}<h1>${SUB_ICON[sub]} ${esc(t(`setSub_${page}_${sub}`))}</h1>${settingsSubPage(page, sub)}`;
  }
  const back = `<a class="back" href="#/settings">← ${esc(t('tabSettings'))}</a>`;
  if (subs) {
    return `${back}<h1>${SETTINGS_ICON[page]} ${esc(t(`setPage_${page}`))}</h1>
  <nav class="set-list" aria-label="${esc(t(`setPage_${page}`))}">${subs.map((x) => `
    <a class="set-item" href="#/settings/${page}/${x}"><span class="set-ico" aria-hidden="true">${SUB_ICON[x]}</span><span class="set-text"><strong>${esc(t(`setSub_${page}_${x}`))}</strong><small>${esc(subSummary(page, x))}</small></span><span class="set-chev" aria-hidden="true">›</span></a>`).join('')}
  </nav>`;
  }
  return `${back}<h1>${SETTINGS_ICON[page]} ${esc(t(`setPage_${page}`))}</h1>${settingsPage(page)}`;
}

function settingsSubPage(page, sub) {
  switch (`${page}/${sub}`) {
    case 'list/view': return listSettings();
    case 'list/shops': return shopSettings();
    case 'pantry/remind': return `
  <form class="form" id="remind-form">
    <label>${esc(t('remindDefault'))}<input name="remindDays" type="number" min="0" step="1" inputmode="numeric" value="${esc(remindDefault())}"></label>
  </form>
  <div class="field-label">${esc(t('notifyTitle'))}</div>
  ${notifySection()}`;
    case 'pantry/low': return lowSettings();
    case 'pantry/staples': return `
  <p class="hint">${esc(t('staplesSettingsHint', live('pantry').filter(isLevel).length))}</p>
  <button type="button" class="btn" data-action="staples-pick">${esc(t('staplesChoose'))}</button>`;
    case 'recipes/people': return `
  <select id="people" aria-label="${esc(t('peopleAll'))}">
    <option value="0" ${globalPeople() ? '' : 'selected'}>${esc(t('peopleAsRecipe'))}</option>
    ${[1, 2, 3, 4, 5, 6, 8, 10, 12].map((k) => `<option value="${k}" ${globalPeople() === k ? 'selected' : ''}>${esc(t('people', k))}</option>`).join('')}
  </select>
  <p class="hint small">${esc(t('peopleAllHint'))}</p>`;
    case 'recipes/tags': return tagSettings();
    case 'recipes/online': return onlineSettings();
    default: return '';
  }
}

function settingsIndex() {
  const last = state.meta.lastSync ? new Date(state.meta.lastSync).toLocaleString(getLang()) : t('never');
  const st = isConnected() ? (state.meta.lastError ? 'error' : state.meta.dirty ? 'pending' : 'synced') : 'local';
  return `
  <h1>${esc(t('tabSettings'))}</h1>
  <div class="set-sync">
    <span class="set-dot ${st}" aria-hidden="true"></span>
    <span class="set-sync-text"><strong>${esc(t(`st_${st}`))}</strong><small>${isConnected() ? `${esc(homeName())} · ${esc(last)}` : esc(t('setSyncHint'))}</small></span>
    ${isConnected() ? `<button type="button" class="btn small" data-action="sync-now">${esc(t('syncShort'))}</button>` : `<a class="btn small primary" href="#/settings/sync">${esc(t('connect'))}</a>`}
  </div>
  <nav class="set-list" aria-label="${esc(t('tabSettings'))}">${SETTINGS_PAGES.map((p) => `
    <a class="set-item" href="${p === 'guide' ? guideHref() : `#/settings/${p}`}"><span class="set-ico" aria-hidden="true">${SETTINGS_ICON[p]}</span><span class="set-text"><strong>${esc(t(`setPage_${p}`))}</strong><small>${esc(settingsSummary(p))}</small></span><span class="set-chev" aria-hidden="true">›</span></a>`).join('')}
  </nav>
  <p class="hint small set-version">Ricette ${esc(APP_VERSION)}</p>`;
}

function settingsPage(page) {
  switch (page) {
    case 'sync': return syncSettings();
    case 'foods': return foodsSettings();
    case 'depts': return deptSettings();
    case 'language': return `
  <form class="form" id="lang-form">
    <label>${esc(t('language'))}
      <select name="lang">${Object.entries(LANGS).map(([k, v]) => `<option value="${k}" ${k === getLang() ? 'selected' : ''}>${v}</option>`).join('')}</select>
    </label>
  </form>
  <p class="hint small">${esc(t('languageHint'))}</p>
  ${lookSettings()}`;
    case 'backup': return `
  <button class="btn" data-action="export">${esc(t('exportData'))}</button>
  <p class="hint">${esc(t('backupHint'))}</p>
  <p class="hint">${esc(t('installHint'))}</p>`;
    default: return '';
  }
}

// v52: Aspetto (theme and colour) lives on Lingua e aspetto; js/theme.js keeps the choice on this device
function lookSettings() {
  const theme = themeChoice(); const accent = accentChoice();
  return `
  <form class="form look-form" id="look-form">
    <fieldset><legend>${esc(t('themeLabel'))}</legend>
      <div class="seg look-theme" role="radiogroup">${THEMES.map((v) => `
        <label><input type="radio" name="theme" value="${v}" ${v === theme ? 'checked' : ''}><span>${esc(t(`theme_${v}`))}</span></label>`).join('')}
      </div>
      <p class="hint small">${esc(t('themeHint'))}</p>
    </fieldset>
    <fieldset class="look-accents"><legend>${esc(t('accentLabel'))}</legend><div class="look-sws">${ACCENTS.map((a) => `
      <label class="look-sw"><input type="radio" name="accent" value="${a}" ${a === accent ? 'checked' : ''}><span class="sw sw-${a}" aria-hidden="true"></span><span>${esc(t(`accent_${a}`))}</span></label>`).join('')}
    </div></fieldset>
  </form>`;
}

// v49: the user guide is a standalone page per language (docs/guide → app/guide-<lang>.html), opened in this tab
function guideHref() { return `guide-${['it', 'en', 'de'].includes(getLang()) ? getLang() : 'en'}.html`; }

// (v62) Your own server: the same one as Everyday's, with a key for Ricette's data. Once it is on, GitHub isn't used.
function serverSettings() {
  const s = state.settings; const on = serverOn(); const m = ui.srvMsg;
  const last = state.meta.lastSync ? new Date(state.meta.lastSync).toLocaleString(getLang()) : t('never');
  const msg = m ? `<p class="conn ${m[0].startsWith('err_') || m[0] === 'contractNewer' ? 'bad' : 'good'}" role="status">${esc(t(...m))}</p>` : '';
  const problem = on && state.meta.lastError && state.meta.lastError !== 'network' ? `<p class="conn bad">${esc(t(`err_${state.meta.lastError}`))}</p>` : '';
  const moving = !on && githubConfigured();
  if (on && !ui.srvEdit) {
    return `
  <div class="gh-card">
    <p class="conn good">✓ ${esc(t('connectedTo'))} <strong>${esc(serverName())}</strong></p>
    ${problem}${msg}
    <div class="button-row">
      <button type="button" class="btn" data-action="sync-now">${esc(t('syncNow'))}</button>
      <button type="button" class="btn ghost" data-action="srv-edit">${esc(t('editConnection'))}</button>
      <button type="button" class="btn small ghost" data-action="wipe-local">${esc(t('wipeLocal'))}</button>
      <button type="button" class="btn ghost danger" data-action="srv-off" ${ui.srvBusy ? 'disabled' : ''}>${esc(t('srvOff'))}</button>
    </div>
    <p class="hint">${esc(t('lastSync'))}: ${esc(last)}${pendingCount() ? ` · ${esc(t('srvWaiting', pendingCount()))}` : ''}</p>
  </div>`;
  }
  return `
  <form class="form" id="srv-form">
    <label>${esc(t('srvUrl'))}<input name="url" type="text" inputmode="url" value="${esc(ui.srvDraft?.url || s.serverUrl)}" placeholder="https://everyday.example.ts.net" autocapitalize="off" autocomplete="off" spellcheck="false"></label>
    <label>${esc(t('srvKey'))}<input name="key" type="password" value="${esc(ui.srvDraft?.key || '')}" placeholder="${esc(on ? maskToken(s.serverKey) : '')}" autocomplete="off" spellcheck="false">
      <small>${esc(t('srvKeyHint'))}</small></label>
    ${msg}
    <div class="button-row">
      <button class="btn primary" ${ui.srvBusy ? 'disabled' : ''}>${esc(t(moving ? 'srvMove' : 'connect'))}</button>
      ${on ? `<button type="button" class="btn" data-action="srv-cancel">${esc(t('cancel'))}</button>` : ''}
    </div>
    ${moving ? `<p class="hint">${esc(t('srvMoveWhy'))}</p>` : ''}
  </form>`;
}
async function saveServer(form) {
  if (ui.srvBusy) return;
  ui.srvDraft = { url: form.url.value, key: form.key.value };
  ui.srvBusy = true;
  clearTimeout(syncTimer);
  // Redraws only this page: the rest of the app stays usable while the photos are copied.
  const say = (...m) => { ui.srvMsg = m; if (route().name === 'settings' && route().id === 'sync') render(); };
  try {
    if (await connectServer(ui.srvDraft.url, ui.srvDraft.key, say)) { ui.srvEdit = false; ui.srvDraft = null; }
  } finally { ui.srvBusy = false; render(); }
  if (serverOn()) runSync();
}
async function stopServer() {
  if (ui.srvBusy) return;
  ui.srvBusy = true; render();
  let left = false;
  try { left = await leaveServer(prefetchAll); } finally { ui.srvBusy = false; }
  ui.srvMsg = null;
  if (!left) toast(t('srvOffWait'));
  render(); updateSyncBadge();
  if (left) runSync();
}

function syncSettings() {
  const s = state.settings;
  const last = state.meta.lastSync ? new Date(state.meta.lastSync).toLocaleString(getLang()) : t('never');
  const server = `<div class="field-label">${esc(t('srvTitle'))}</div>${serverSettings()}`;
  if (serverOn()) return server;
  return `${server}
  <div class="field-label">GitHub</div>
  ${isConnected() && !ui.ghEdit ? `
  <div class="gh-card">
    <p class="conn good">✓ ${esc(t('connectedTo'))} <strong>${esc(s.owner)}/${esc(s.repo)}</strong>${s.branch && s.branch !== 'main' ? ` (${esc(s.branch)})` : ''}</p>
    <p class="hint">${esc(t('token'))}: <code>${esc(maskToken(s.token))}</code> · ${esc(t('tokenHint'))}</p>
    ${ui.connMsg && ui.connMsg.startsWith('err') ? `<p class="conn bad">${esc(t(ui.connMsg))}</p>` : ''}
    <div class="button-row">
      <button type="button" class="btn" data-action="sync-now">${esc(t('syncNow'))}</button>
      <button type="button" class="btn ghost" data-action="gh-edit">${esc(t('editConnection'))}</button>
      <button type="button" class="btn small ghost" data-action="wipe-local">${esc(t('wipeLocal'))}</button>
      <button type="button" class="btn ghost danger" data-action="gh-disconnect">${esc(t('disconnect'))}</button>
    </div>
    <p class="hint">${esc(t('lastSync'))}: ${esc(last)}</p>
    ${fileSizesBlock()}
  </div>` : `
  <form class="form" id="gh-form">
    <div class="two">
      <label>${esc(t('owner'))}<input name="owner" value="${esc(s.owner)}" autocapitalize="off" autocomplete="off" spellcheck="false"></label>
      <label>${esc(t('repo'))}<input name="repo" value="${esc(s.repo)}" placeholder="ricette" autocapitalize="off" autocomplete="off" spellcheck="false"></label>
    </div>
    <label>${esc(t('token'))}<input name="token" type="password" value="" autocomplete="off" spellcheck="false" placeholder="${esc(s.token ? t('tokenKeep', maskToken(s.token)) : 'github_pat_…')}">
      <small>${esc(t('tokenHint'))}</small></label>
    <label>${esc(t('branch'))}<input name="branch" value="${esc(s.branch || 'main')}" autocapitalize="off"></label>
    ${ui.connMsg ? `<p class="conn ${ui.connMsg.startsWith('err') ? 'bad' : 'good'}">${esc(t(ui.connMsg))}</p>` : ''}
    <div class="button-row">
      <button class="btn primary">${esc(t('saveTest'))}</button>
      ${isConnected() ? `<button type="button" class="btn" data-action="gh-cancel">${esc(t('cancel'))}</button>` : ''}
    </div>
    <p class="hint">${esc(t('setupHelp'))}</p>
  </form>`}
`;
}

// ---------- photos from the web ----------

const PHOTO_KEYS = { pixabay: 'pixabayKey', pexels: 'pexelsKey' };
function photoKey(svc) { return String(pref(PHOTO_KEYS[svc], '') || ''); }
function photoKeys() { return { pixabay: photoKey('pixabay'), pexels: photoKey('pexels') }; }
const SRC_LABEL = { wikipedia: 'Wikipedia', pixabay: 'Pixabay', pexels: 'Pexels', openverse: 'Openverse' };

async function usePickedPhoto(edit, c, credit) {
  try {
    const res = await fetch(c.url);
    if (!res.ok) throw new Error('img');
    const blob = await res.blob();
    if (!/^image\//.test(blob.type)) throw new Error('img');
    const path = await addPhoto(edit.id, blob);
    edit.photos.unshift(path);
    edit.imageCredit = credit ? { ...credit, photo: path } : null;
    edit.pendingImage = null;
    return true;
  } catch {
    // the picture's server doesn't let apps download it: show it from its address, GitHub saves a copy
    const inp = document.querySelector('#edit-form input[name=image]');
    if (inp) inp.value = c.url;
    edit.imageCredit = credit ? { ...credit, photo: c.url } : null;
    edit.pendingImage = { url: c.url, credit, referer: credit?.url || '' };
    return false;
  }
}

function openPhotoSearch() {
  const edit = ui.edit;
  if (!edit) return;
  const form = $('#edit-form');
  const title = form?.title.value.trim() || '';
  let found = [];
  const lang = textLang(`${title} ${editIngText()}`) || getLang();
  const grid = () => found.length
    ? found.map((c, i) => `<button type="button" class="pick" data-i="${i}" title="${esc(c.title || '')}"><img src="${esc(c.thumb || c.url)}" alt="" loading="lazy" referrerpolicy="no-referrer"><span class="pick-src">${SRC_LABEL[c.source] || c.source}</span></button>`).join('')
    : '';
  const draw = (state, note = '') => {
    const el = modal.querySelector('#pick-grid');
    if (!el) return;
    el.innerHTML = state === 'busy' ? `<p class="hint"><span class="spinner"></span> ${esc(t('searching'))}</p>` : (grid() || `<p class="hint">${esc(t('noPhotosFound'))}</p>`);
    modal.querySelector('#pick-note').innerHTML = note;
  };
  const search = async (q) => {
    draw('busy');
    const keys = photoKeys();
    const r = await photoCandidates(q, { lang, keys });
    found = r.list;
    const note = r.errors.includes('pixabay_key') ? `<span class="warn">${esc(t('photoKeyBad', 'Pixabay'))}</span>`
      : r.errors.includes('pexels_key') ? `<span class="warn">${esc(t('photoKeyBad', 'Pexels'))}</span>`
        : !keys.pixabay && !keys.pexels ? esc(t('pixabayHintNoKey')) : '';
    draw('ok', note);
  };
  openModal(`
    <h2>🔍 ${esc(t('searchPhotoOnline'))}</h2>
    <div class="row"><input id="pick-q" value="${esc(title)}" autocomplete="off" placeholder="${esc(t('title'))}"><button type="button" class="btn" id="pick-go">🔍 ${esc(t('searchBtn'))}</button></div>
    <div class="pick-grid" id="pick-grid"></div>
    <p class="hint small" id="pick-note"></p>
    <div class="button-row"><button class="btn" value="cancel" formnovalidate>${esc(t('cancel'))}</button></div>`, () => {});
  modal.onclick = async (e) => {
    if (e.target.closest('#pick-go')) { search(modal.querySelector('#pick-q').value.trim() || title); return; }
    const b = e.target.closest('.pick');
    if (!b) return;
    const c = found[+b.dataset.i];
    b.classList.add('busy');
    const credit = await creditFor(c);
    const stored = await usePickedPhoto(edit, c, credit);
    if (modal.open) modal.close();
    refreshPhotoStrip();
    toast(t(stored ? 'photoAdded' : 'photoLinked'));
  };
  modal.querySelector('#pick-q').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); search(e.target.value.trim() || title); } });
  if (navigator.onLine) search(title || '');
  else draw('ok', esc(t('offline')));
}

// ---------- recipe ideas from the web ----------

const SITE_NAMES = { mealdb: 'TheMealDB', giallozafferano: 'GialloZafferano', cucchiaio: "Il Cucchiaio d'Argento", chefkoch: 'Chefkoch', bbcgoodfood: 'BBC Good Food' };
const ALL_SITES = ['giallozafferano', 'cucchiaio', 'chefkoch', 'bbcgoodfood'];
function onlineSources() {
  const v = pref('onlineSources', null) || {};
  return { mealdb: v.mealdb !== false, github: v.github !== false, sites: Array.isArray(v.sites) ? v.sites.filter((x) => ALL_SITES.includes(x)) : [...ALL_SITES] };
}
function maxMissing() { const n = Number(pref('maxMissing', 3)); return Number.isFinite(n) && n >= 0 ? Math.round(n) : 3; }
function lastSearch() { return live('queue').filter((q) => q.type === 'search').sort((a, b) => (b.addedAt || 0) - (a.addedAt || 0))[0] || null; }

function onlineState() {
  if (!ui.online) {
    const last = lastSearch();
    const exp = expiringItems().map((x) => x.p.name);
    ui.online = { selected: last?.ingredients ? [...last.ingredients] : exp.slice(0, 3), extra: [], mealdb: null, mealdbStatus: '', showHidden: false };
  }
  return ui.online;
}

function onlineIngredientChoices() {
  const o = onlineState();
  const exp = new Set(expiringItems().map((x) => x.p.id));
  const items = live('pantry').filter((p) => atHome(p) && !isBasicName(p.name))
    .sort((a, b) => (exp.has(b.id) - exp.has(a.id)) || normalizeName(a.name).localeCompare(normalizeName(b.name)));
  const names = [...new Set([...items.map((p) => p.name), ...o.extra])];
  return { names, expiring: new Set(items.filter((p) => exp.has(p.id)).map((p) => p.name)) };
}

function onlineResults() {
  const o = onlineState();
  const src = onlineSources();
  const last = lastSearch();
  const site = last && last.status === 'done' && src.github ? (last.results || []).filter((r) => src.sites.includes(r.source)) : [];
  const all = [...(src.mealdb ? o.mealdb || [] : []), ...site];
  return rankOnline(all, { pantry: live('pantry'), selected: o.selected, maxMissing: maxMissing(), basics: state.settings.basics !== false });
}

function onlineCard(r) {
  const saved = live('recipes').find((x) => x.url && x.url === r.url);
  const key = esc(r.url || r.id);
  return `<li class="online-item">
    <a class="s-main" href="${esc(r.url)}" target="_blank" rel="noopener">
      <span class="s-thumb">${r.image ? `<img src="${esc(r.image)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : ''}<span>${esc((r.title || '?').charAt(0))}</span></span>
      <span class="s-text">
        <strong>${esc(r.title)}</strong>
        <span class="src-badge">${esc(SITE_NAMES[r.source] || r.source)}${r.lang ? ` · ${esc(r.lang.toUpperCase())}` : ''}</span>
        ${r.usesSelected.length ? `<span class="uses">✓ ${esc(t('usesYours'))}: ${esc(r.usesSelected.join(', '))}</span>` : ''}
        ${r.c.missing.length ? `<span class="missing">${esc(t('missingN', r.c.missing.length))}: ${esc(r.c.missing.map((m) => m.name).join(', '))}</span>` : `<span class="have-all">✓ ${esc(t('haveAll'))}</span>`}
      </span>
    </a>
    ${saved ? `<a class="btn small" href="#/recipe/${encodeURIComponent(saved.id)}">✓ ${esc(t('alreadySaved'))}</a>` : `<button class="btn small primary" data-action="online-import" data-value="${key}">＋ ${esc(t('saveRecipe'))}</button>`}
  </li>`;
}

function onlineSection() {
  const o = onlineState();
  const src = onlineSources();
  const { names, expiring } = onlineIngredientChoices();
  const last = lastSearch();
  const waiting = last && last.status === 'pending';
  const anySource = src.mealdb || (src.github && src.sites.length);
  const ranked = (o.mealdb || last) ? onlineResults() : null;
  const statusLine = () => {
    const parts = [];
    if (src.mealdb && o.mealdbStatus) parts.push(`${SITE_NAMES.mealdb}: ${o.mealdbStatus === 'busy' ? '<span class="spinner"></span>' : esc(t(`os_${o.mealdbStatus}`, (o.mealdb || []).length))}`);
    if (src.github && last) {
      if (waiting) parts.push(`<span class="spinner"></span> ${esc(t(isConfigured() ? 'searchingSites' : 'searchNeedsGithub', (last.sites || []).map((k) => SITE_NAMES[k]).join(', ')))}`);
      else for (const [k, st] of Object.entries(last.siteStatus || {})) parts.push(`${esc(SITE_NAMES[k] || k)}: ${esc(t(`os_${st}`, (last.results || []).filter((r) => r.source === k).length))}`);
    }
    return parts.length ? `<p class="online-status">${parts.join(' · ')}</p>` : '';
  };
  return `<section class="online-box" id="online">
    <h2>🌐 ${esc(t('onlineIdeas'))}</h2>
    ${!anySource ? `<p class="hint">${esc(t('onlineOff'))} <a href="#/settings/recipes/online">${esc(t('tabSettings'))}</a></p>` : `
    <p class="hint small">${esc(t('onlinePick'))}</p>
    <div class="f-chips online-chips">${names.map((n) => `<button type="button" class="chip ${o.selected.includes(n) ? 'on' : ''}" data-action="online-toggle" data-value="${esc(n)}">${expiring.has(n) ? '⏳ ' : ''}${esc(n)}</button>`).join('')}
      <form id="online-add-form" class="chip-add"><input id="online-add" placeholder="+ ${esc(t('otherIngredient'))}" autocomplete="off"></form></div>
    <div class="button-row">
      <button type="button" class="btn primary" data-action="online-search" ${o.selected.length && navigator.onLine ? '' : 'disabled'}>✨ ${esc(t('suggestRecipes'))}</button>
      ${o.selected.length ? `<button type="button" class="btn ghost small" data-action="online-clear">${esc(t('clearSelection'))}</button>` : ''}
    </div>
    <p class="hint small">${esc(t('onlineMax', maxMissing()))} · <a href="#/settings/recipes/online">${esc(t('change'))}</a></p>
    ${statusLine()}
    ${ranked ? `<ul class="suggest online-list">${ranked.shown.map(onlineCard).join('')}</ul>
      ${!ranked.shown.length && !waiting && o.mealdbStatus !== 'busy' ? `<p class="empty">${esc(t('noOnlineMatch'))}</p>` : ''}
      ${ranked.hidden.length ? `<button type="button" class="btn ghost small" data-action="online-hidden">${esc(t(o.showHidden ? 'hideMoreMissing' : 'showMoreMissing', ranked.hidden.length, maxMissing()))}</button>
        ${o.showHidden ? `<ul class="suggest online-list more">${ranked.hidden.map(onlineCard).join('')}</ul>` : ''}` : ''}` : ''}`}
  </section>`;
}

async function runOnlineSearch() {
  const o = onlineState();
  const src = onlineSources();
  if (!o.selected.length) return;
  // the sites, via the GitHub job (about a minute)
  if (src.github && src.sites.length) {
    for (const q of live('queue').filter((x) => x.type === 'search')) remove('queue', q.id);
    upsert('queue', {
      id: `s${uid().slice(0, 10)}`, type: 'search', ingredients: [...o.selected], terms: searchTerms(o.selected),
      sites: src.sites, status: 'pending', addedAt: Date.now(),
    }, { silent: true });
    changed();
  }
  // TheMealDB, straight from here (a few seconds)
  if (src.mealdb) {
    o.mealdb = [];
    o.mealdbStatus = 'busy';
    render();
    try {
      o.mealdb = await mealdbSearch(o.selected);
      o.mealdbStatus = o.mealdb.length ? 'ok' : 'none';
    } catch {
      o.mealdbStatus = 'unreachable';
    }
  }
  render();
}

function saveOnlineRecipe(key) {
  const r = [...onlineResults().shown, ...onlineResults().hidden].find((x) => (x.url || x.id) === key);
  if (!r) return;
  const id = uid();
  const credit = r.image ? { title: SITE_NAMES[r.source] || r.source, creator: '', license: '', url: r.url } : null;
  upsert('recipes', {
    id, title: r.title, servings: r.servings || 4, time: r.time || '', url: r.url,
    image: r.image || '', photos: [], imageCredit: credit ? { ...credit, photo: r.image } : null,
    ingredients: withFoods(parseIngs(groupLines(r.ingredients || []))),
    steps: r.steps || [], notes: '', cuisine: r.area && !/unknown/i.test(r.area) ? r.area : (r.cuisine || ''), source: null, folderId: folderOf(state.settings.importFolder) ? state.settings.importFolder : null,
    parsed: true, review: false, createdAt: Date.now(), photoTried: Date.now(), stage: 'try',
  }, { silent: true });
  if (r.image && isConfigured()) {
    upsert('queue', { id: `im${uid().slice(0, 8)}`, type: 'image', recipeId: id, url: r.image, referer: r.url, credit, status: 'pending', addedAt: Date.now() }, { silent: true });
  }
  changed();
  toast(t('recipeSaved'));
}

// ---------- settings: online ----------

function keyBlock(svc) {
  const key = photoKey(svc);
  const name = SRC_LABEL[svc];
  const msg = ui.keyMsg && ui.keyMsg.svc === svc ? ui.keyMsg.r : '';
  const msgText = msg ? t(`key_${msg}`, name) : '';
  if (key && ui.keyEdit !== svc) {
    return `<div class="gh-card key-card" data-svc="${svc}">
      <p class="conn good">✓ ${esc(t('keySaved', name))} <code>${esc(maskToken(key))}</code></p>
      ${msg ? `<p class="conn ${msg === 'ok' ? 'good' : 'bad'}">${esc(msgText)}</p>` : ''}
      <div class="button-row">
        <button type="button" class="btn small" data-action="key-test" data-value="${svc}">${esc(t('test'))}</button>
        <button type="button" class="btn small ghost" data-action="key-edit" data-value="${svc}">${esc(t('change'))}</button>
        <button type="button" class="btn small ghost danger" data-action="key-remove" data-value="${svc}">${esc(t('remove'))}</button>
      </div></div>`;
  }
  return `<form class="form key-form" id="${svc}-form" data-svc="${svc}">
      <label>${esc(t(`${svc}Key`))}<input name="key" id="${svc}-key" type="password" autocomplete="off" spellcheck="false" placeholder="${esc(t('keyPh'))}"></label>
      ${msg && msg !== 'ok' ? `<p class="conn bad">${esc(msgText)}</p>` : ''}
      <div class="button-row"><button class="btn primary">${esc(t('saveTest'))}</button>${key ? `<button type="button" class="btn" data-action="key-cancel" data-value="${svc}">${esc(t('cancel'))}</button>` : ''}</div>
      ${svc === 'pixabay' ? `<details class="howto"><summary>${esc(t('pixabayHow'))}</summary><ol>
        <li>${t('pixabayStep1')}</li><li>${t('pixabayStep2')}</li><li>${esc(t('pixabayStep3', t('saveTest')))}</li>
      </ol><p class="hint small">${esc(t('keyWhere'))}</p></details>` : ''}
    </form>`;
}

function onlineSettings() {
  const src = onlineSources();
  return `
  <div class="field-label">${esc(t('photosOnline'))}</div>
  <label class="check"><input type="checkbox" data-pref="autoPhotos" ${pref('autoPhotos', true) !== false ? 'checked' : ''}> <span>${esc(t('autoPhotos'))}<small>${esc(t('autoPhotosHint'))}</small></span></label>
  ${keyBlock('pixabay')}
  <p class="hint small">${esc(t('photoSourcesFree'))}</p>
  ${photoKey('pexels') || ui.keyEdit === 'pexels' ? keyBlock('pexels') : `<details class="howto"><summary>${esc(t('pexelsHaveKey'))}</summary>${keyBlock('pexels')}</details>`}
  <div class="field-label">${esc(t('onlineRecipes'))}</div>
  <label class="check"><input type="checkbox" data-src="mealdb" ${src.mealdb ? 'checked' : ''}> <span>TheMealDB<small>${esc(t('srcMealdbHint'))}</small></span></label>
  <label class="check"><input type="checkbox" data-src="github" ${src.github ? 'checked' : ''}> <span>${esc(t('srcSites'))}<small>${esc(t('srcSitesHint'))}</small></span></label>
  ${src.github ? `<div class="site-list">${ALL_SITES.map((k) => `<label class="check"><input type="checkbox" data-site="${k}" ${src.sites.includes(k) ? 'checked' : ''}> <span>${esc(SITE_NAMES[k])}</span></label>`).join('')}</div>` : ''}
  <label class="inline-num">${esc(t('maxMissingLabel'))} <input type="number" id="max-missing" min="0" max="20" step="1" inputmode="numeric" value="${maxMissing()}"></label>
  <p class="hint small">${esc(t('maxMissingHint'))}</p>`;
}

// ---------- shopping list settings ----------

function listSettings() {
  const mode = listMode();
  return `
  <div class="field-label">${esc(t('listView'))}</div>
  <label class="sort-pick">⇅ <select id="settings-list-mode" aria-label="${esc(t('listView'))}">${availableModes(hasShops()).map((m) => `<option value="${m}" ${m === mode ? 'selected' : ''}>${esc(t(`listMode_${m}`))}</option>`).join('')}</select></label>
  <p class="hint small">${esc(t('listViewHint'))}</p>
  <p class="hint small">${esc(t('deptOrderMoved'))} <a href="#/settings/depts">${esc(t('setPage_depts'))}</a></p>`;
}

// ---------- shops (shared with Everyday: data/shops.json, same format) ----------

function shopsSorted() {
  return live('shops').slice().sort((a, b) => (Number.isFinite(a.order) ? a.order : 1e9) - (Number.isFinite(b.order) ? b.order : 1e9) || String(a.name).localeCompare(String(b.name)));
}
function shopById(id) { return live('shops').find((x) => x.id === id); }
const hhmm = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const toMin = (v) => { const m = /^(\d{1,2}):(\d{2})/.exec(v || ''); return m ? +m[1] * 60 + +m[2] : null; };
// ISO weekday 1 = Monday … 7 = Sunday (1 Jan 2024 was a Monday)
function weekdayName(d, style = 'short') { return new Date(2024, 0, d).toLocaleDateString(getLang(), { weekday: style }); }
function daysText(days) {
  const ds = [...new Set(days)].sort((a, b) => a - b);
  const runs = [];
  for (const d of ds) { const r = runs[runs.length - 1]; if (r && d === r[1] + 1) r[1] = d; else runs.push([d, d]); }
  return runs.map(([a, b]) => (a === b ? weekdayName(a) : b === a + 1 ? `${weekdayName(a)}, ${weekdayName(b)}` : `${weekdayName(a)}–${weekdayName(b)}`)).join(', ');
}
function dateText(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(getLang(), { weekday: 'short', day: 'numeric', month: 'short' });
}
/** "Mon–Fri 08:00–12:30, 15:30–19:30 · Sat 08:00–12:00" */
function hoursText(shop) {
  const rows = (shop.hours || []).filter((h) => Number.isFinite(h.from) && Number.isFinite(h.to));
  if (!rows.length) return t('shopAlwaysOpen');
  const groups = new Map();
  for (const h of rows) {
    const key = h.date ? `d:${h.date}` : `w:${[...new Set(h.days || [])].sort().join(',')}`;
    if (!groups.has(key)) groups.set(key, { label: h.date ? dateText(h.date) : daysText(h.days || []), ranges: [] });
    groups.get(key).ranges.push([h.from, h.to]);
  }
  return [...groups.values()].map((g) => `${g.label} ${g.ranges.sort((a, b) => a[0] - b[0]).map(([a, b]) => `${hhmm(a)}–${hhmm(b)}`).join(', ')}`).join(' · ');
}

// v55.1: a shop saved with only its name ("da completare" until it has an address or hours)
const NEW_SHOP_HOURS = { week: [{ days: [1, 2, 3, 4, 5, 6], from: 480, to: 1200 }], morning: [{ days: [1, 2, 3, 4, 5, 6], from: 420, to: 780 }] };
const shopIncomplete = (sh) => Boolean(sh) && !String(sh.place || '').trim() && !(sh.hours || []).length;
const mapsLink = (place) => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(place)}`;
function newShopPanelHtml() {
  const chip = (act, v, label) => `<button type="button" class="chip" data-action="${act}" data-value="${v}" aria-pressed="false">${esc(label)}</button>`;
  return `<div class="ns-panel" id="ns-panel" hidden>
    <strong class="ns-title">🏪 ${esc(t('newShop'))}</strong>
    <label class="sl-field">${esc(t('shopName'))}<input id="sl-new-shop-name" placeholder="${esc(t('newShopPh'))}" autocomplete="off"></label>
    <small class="ns-dup" id="ns-dup" hidden></small>
    <label class="sl-field"><span>${esc(t('shopPlace'))} <small>${esc(t('optional'))}</small></span><input id="ns-place" placeholder="${esc(t('shopPlacePh'))}" autocomplete="off"></label>
    <div class="sl-field"><span>${esc(t('shopHours'))} <small>${esc(t('optional'))}</small></span>
      <div class="ns-chips">${chip('ns-hours', 'none', t('hoursNone'))}${chip('ns-hours', 'week', t('hoursWeek'))}${chip('ns-hours', 'morning', t('hoursMorning'))}${chip('ns-hours', 'other', t('hoursOther'))}</div>
      <small class="ns-hint" id="ns-hours-hint" hidden>${esc(t('hoursOtherHint'))}</small></div>
    <div class="sl-field"><span>${esc(t('shopMinutesQ'))}</span>
      <div class="ns-chips">${[15, 30, 45, 60].map((m) => chip('ns-min', m, t('shopVisit', m))).join('')}</div></div>
    <div class="ns-actions"><button type="button" class="btn primary" data-action="ns-save">${esc(t('shopSave'))}</button><button type="button" class="btn" data-action="ns-cancel">${esc(t('cancel'))}</button></div>
    <small class="ns-hint">${esc(t('shopLaterHint'))}</small>
  </div>`;
}

function shopSettings() {
  const shops = shopsSorted();
  const todo = shops.filter(shopIncomplete);
  return `
  <p class="hint">${esc(t('shopsHint'))}</p>
  ${todo.length ? `<div class="card shops-todo">${esc(todo.length === 1 ? t('shopsTodoOne', todo[0].name) : t('shopsTodoN', todo.length))}</div>` : ''}
  ${shops.length ? `<ul class="shop-list" data-sortable="shops-settings">${shops.map((sh) => `<li data-sort-key="${esc(sh.id)}">
      ${grip(`s-${sh.id}`, sh.name)}
      <div class="shop-info"><strong>${esc(sh.name)}</strong><small>${esc(hoursText(sh))}${sh.minutes ? ` · ⏱ ${esc(t('shopVisit', sh.minutes))}` : ''}</small>${sh.place ? `<small>📍 ${esc(sh.place)}</small>` : ''}${shopIncomplete(sh) ? `<small class="shop-todo">• ${esc(t('shopTodo'))}</small>` : ''}</div>
      <button type="button" class="btn small ghost" data-action="shop-edit" data-id="${esc(sh.id)}" aria-label="${esc(t('shopEdit'))}">✎</button>
    </li>`).join('')}</ul><p class="hint small">${esc(t('shopsOrderHint'))}</p>` : `<p class="hint">${esc(t('shopsNone'))}</p>`}
  <button type="button" class="btn" data-action="shop-new">+ ${esc(t('shopNew'))}</button>`;
}

function hoursRowsHtml(rows) {
  return rows.map((h, i) => `<div class="hours-row" data-i="${i}">
    ${h.date != null
      ? `<label class="hours-date">${esc(t('shopOnDate'))}<input type="date" name="date${i}" value="${esc(h.date)}" required></label>`
      : `<div class="day-chips" role="group" aria-label="${esc(t('shopDays'))}">${[1, 2, 3, 4, 5, 6, 7].map((d) => `<button type="button" class="chip ${(h.days || []).includes(d) ? 'on' : ''}" data-h="day" data-i="${i}" data-d="${d}" aria-pressed="${(h.days || []).includes(d)}" title="${esc(weekdayName(d, 'long'))}">${esc(weekdayName(d, 'narrow'))}</button>`).join('')}</div>`}
    <div class="hours-times">
      <input type="time" name="from${i}" value="${Number.isFinite(h.from) ? hhmm(h.from) : ''}" required aria-label="${esc(t('shopFrom'))}">
      <span>–</span>
      <input type="time" name="to${i}" value="${Number.isFinite(h.to) ? hhmm(h.to) : ''}" required aria-label="${esc(t('shopTo'))}">
      <button type="button" class="icon" data-h="del" data-i="${i}" aria-label="${esc(t('remove'))}">×</button>
    </div>
  </div>`).join('');
}

function openShopEdit(id) {
  const existing = id ? shopById(id) : null;
  const shops = shopsSorted();
  const draft = existing ? JSON.parse(JSON.stringify(existing))
    : { id: uid(), name: '', minutes: 30, hours: [], place: '', link: '', order: shops.length ? Math.max(...shops.map((x) => x.order || 0)) + 1 : 0 };
  draft.hours ||= [];
  openModal(`
    <h2>🏪 ${esc(t(existing ? 'shopEdit' : 'shopNew'))}</h2>
    <label>${esc(t('shopName'))}<input name="name" value="${esc(draft.name)}" required autocomplete="off"></label>
    <label>${esc(t('shopMinutes'))}<input name="minutes" type="number" min="1" step="1" inputmode="numeric" value="${esc(draft.minutes ?? 30)}"></label>
    <div class="field-label">${esc(t('shopHours'))}</div>
    <p class="hint small">${esc(t('shopHoursHint'))}</p>
    <div id="shop-hours">${hoursRowsHtml(draft.hours)}</div>
    <div class="button-row">
      <button type="button" class="btn small" data-h="add-days">+ ${esc(t('shopAddDays'))}</button>
      <button type="button" class="btn small" data-h="add-date">+ ${esc(t('shopAddDate'))}</button>
    </div>
    <label>${esc(t('shopPlace'))}<input name="place" value="${esc(draft.place || '')}" autocomplete="off" placeholder="${esc(t('shopPlacePh'))}" ${existing && shopIncomplete(existing) ? 'class="todo"' : ''}></label>
    <label>${esc(t('shopLink'))}<input name="link" type="url" value="${esc(draft.link || '')}" placeholder="https://maps.app.goo.gl/…"></label>
    <div class="button-row">
      <button class="btn primary" value="ok">${esc(t('save'))}</button>
      <button class="btn" value="cancel" formnovalidate>${esc(t('cancel'))}</button>
      ${existing ? `<button class="btn danger" value="delete" formnovalidate>${esc(t('delete'))}</button>` : ''}
    </div>`, (form, action) => {
    if (action === 'delete') {
      const snap = { ...draft };
      remove('shops', draft.id); // items still naming it count it as gone (spec: deleted shops are ignored)
      changed();
      toast(t('shopDeleted', snap.name), { undo: () => { upsert('shops', snap); changed(); } });
      return;
    }
    readHours(form, draft);
    const hours = draft.hours
      .filter((h) => Number.isFinite(h.from) && Number.isFinite(h.to) && h.to > h.from && (h.date || (h.days || []).length))
      .map((h) => (h.date ? { date: h.date, from: h.from, to: h.to } : { days: [...new Set(h.days)].sort((a, b) => a - b), from: h.from, to: h.to }));
    const minutes = Math.round(Number(form.minutes.value));
    upsert('shops', {
      ...draft, name: form.name.value.trim(), minutes: minutes > 0 ? minutes : 30, hours,
      place: form.place.value.trim(), link: (() => { const l = form.link.value.trim(), pl = form.place.value.trim(); return (!l || l.startsWith('https://www.google.com/maps/search/')) && pl ? mapsLink(pl) : l; })(), // v55.1: a Maps link made from the address follows it
    }, { silent: true });
    changed();
  });
  const form = modal.querySelector('form');
  const box = modal.querySelector('#shop-hours');
  const redraw = () => { readHours(form, draft); box.innerHTML = hoursRowsHtml(draft.hours); validateHours(form, draft); };
  modal.onclick = (e) => {
    const b = e.target.closest('[data-h]');
    if (!b) return;
    const i = Number(b.dataset.i);
    if (b.dataset.h === 'day') { readHours(form, draft); const ds = new Set(draft.hours[i].days || []); const d = Number(b.dataset.d); if (ds.has(d)) ds.delete(d); else ds.add(d); draft.hours[i].days = [...ds]; box.innerHTML = hoursRowsHtml(draft.hours); validateHours(form, draft); }
    else if (b.dataset.h === 'del') { readHours(form, draft); draft.hours.splice(i, 1); box.innerHTML = hoursRowsHtml(draft.hours); validateHours(form, draft); }
    else if (b.dataset.h === 'add-days') { readHours(form, draft); draft.hours.push({ days: [1, 2, 3, 4, 5], from: 480, to: 1140 }); redraw(); }
    else if (b.dataset.h === 'add-date') { readHours(form, draft); draft.hours.push({ date: todayStr(), from: 540, to: 720 }); redraw(); }
  };
  modal.oninput = () => validateHours(form, draft);
}

function readHours(form, draft) {
  draft.hours.forEach((h, i) => {
    const f = form.elements[`from${i}`]; const to = form.elements[`to${i}`]; const d = form.elements[`date${i}`];
    if (f) h.from = toMin(f.value);
    if (to) h.to = toMin(to.value);
    if (d) h.date = d.value;
  });
}
// "to" before "from", or a weekday row without days: the browser won't let the form be saved
function validateHours(form, draft) {
  draft.hours.forEach((h, i) => {
    const f = form.elements[`from${i}`]; const to = form.elements[`to${i}`];
    if (!f || !to) return;
    const a = toMin(f.value); const b = toMin(to.value);
    to.setCustomValidity(a != null && b != null && b <= a ? t('shopToAfterFrom') : '');
    if (h.date == null) f.setCustomValidity((h.days || []).length ? '' : t('shopPickDays'));
  });
}

// ---------- several items at once ----------

function selBar(open) {
  const n = [...ui.sel].filter((id) => open.some((i) => i.id === id)).length;
  return `<div class="sel-bar" role="toolbar" aria-label="${esc(t('selectMany'))}">
    <div class="sel-top">
      <span class="sel-n">${esc(t('selectedN', n))}</span>
      <button type="button" class="link-btn" data-action="sel-all">${esc(t(n === open.length ? 'selectNone' : 'selectAll'))}</button>
      <button type="button" class="btn small" data-action="sel-done">${esc(t('done'))}</button>
    </div>
    <div class="sel-actions">
      <button type="button" class="btn small primary" data-action="sel-shops" ${n ? '' : 'disabled'}>🏪 ${esc(t('itemShopsShort'))}</button>
      <button type="button" class="btn small ghost danger" data-action="sel-delete" ${n ? '' : 'disabled'} aria-label="${esc(t('delete'))}">🗑 ${esc(t('delete'))}</button>
    </div>
  </div>`;
}

function selectedItems() { return [...(ui.sel || [])].map((id) => get('shopping', id)).filter((i) => i && !i.checked); }

function openShopsForMany() {
  const items = selectedItems();
  const shops = shopsSorted();
  if (!items.length) return;
  if (!shops.length) { toast(t('shopsNone')); return; }
  let picked = [];
  const has = (sid) => items.filter((i) => itemShopIds(i).includes(sid)).length;
  const chips = () => shops.map((sh) => { const n = picked.indexOf(sh.id); const k = has(sh.id); return `<button type="button" class="chip ${n >= 0 ? 'on' : ''}" data-pick="${esc(sh.id)}" aria-pressed="${n >= 0}">${n >= 0 && picked.length > 1 ? `<b>${n + 1}</b> ` : ''}${esc(sh.name)}${k ? ` <small>${k}/${items.length}</small>` : ''}</button>`; }).join('');
  openModal(`
    <h2>🏪 ${esc(t('shopsForN', items.length))}</h2>
    <p class="hint small">${esc(items.map((i) => i.name).slice(0, 8).join(', '))}${items.length > 8 ? ' …' : ''}</p>
    <div class="f-chips shop-chips" id="many-shops">${chips()}</div>
    <p class="hint small">${esc(t('manyShopsHint'))}</p>
    <div class="seg" role="radiogroup" aria-label="${esc(t('shopsHow'))}">
      <label><input type="radio" name="how" value="add" checked> ${esc(t('shopsHowAdd'))}</label>
      <label><input type="radio" name="how" value="replace"> ${esc(t('shopsHowReplace'))}</label>
    </div>
    <div class="button-row">
      <button class="btn primary" value="ok">${esc(t('apply'))}</button>
      <button class="btn" value="cancel" formnovalidate>${esc(t('cancel'))}</button>
      <button class="btn ghost" value="delete" formnovalidate>${esc(t('shopsClearMany'))}</button>
    </div>`, (form, action) => {
    const how = form.how.value;
    for (const it of selectedItems()) {
      let shopsNew;
      if (action === 'delete') shopsNew = []; // any shop
      else if (how === 'replace') shopsNew = picked;
      else shopsNew = [...(it.shops || []), ...picked.filter((x) => !(it.shops || []).includes(x))];
      // everything else on the item (Everyday's fields too) stays as it is
      upsert('shopping', { ...it, shops: shopsNew }, { silent: true });
    }
    toast(t('shopsSetN', items.length));
    ui.sel = null;
    changed();
  });
  modal.onclick = (e) => {
    const b = e.target.closest('[data-pick]');
    if (!b) return;
    const sid = b.dataset.pick;
    picked = picked.includes(sid) ? picked.filter((x) => x !== sid) : [...picked, sid];
    modal.querySelector('#many-shops').innerHTML = chips();
  };
}

// "open until 12:30" / "opens at 15:30" / "opens Mon 08:00", next to a shop's name on the list
function shopHead(id) {
  const sh = shopById(id);
  if (!sh) return '';
  const st = shopStatus(sh);
  const txt = st.state === 'always' ? '' : st.state === 'open' ? t('shopOpenUntil', hhmm(st.until))
    : st.state === 'later' ? t('shopOpensAt', hhmm(st.at)) : st.state === 'next' ? t('shopOpensOn', dateText(st.date).split(' ')[0].replace(/,$/, ''), hhmm(st.at)) : t('shopClosedWeek');
  const link = sh.link ? ` <a class="shop-link" href="${esc(sh.link)}" target="_blank" rel="noopener" aria-label="${esc(sh.place || sh.link)}">📍</a>` : '';
  const trip = upcomingTrips().find((tr) => (tr.shops || []).includes(id));
  const tripTxt = trip ? `<span class="shop-trip">🛒 ${esc(tripWhen(trip))}</span>` : '';
  return txt || link || tripTxt ? `<span class="shop-status ${st.state}">${esc(txt)}${link}${tripTxt}</span>` : '';
}

// An item's own shops that still exist, in its order of preference
function itemShopIds(i) { return (i.shops || []).filter((id) => shopById(id)); }

function openItemEdit(id) { openProductSheet({ listId: id }); }

// ---------- Settings → Ingredienti: names nothing recognises, your own foods, extra names ----------

function unknownFoodNames() {
  const seen = new Map();
  const add = (x, where) => {
    if (!x || !x.name || (x.foodPinned && !x.food)) return;
    if (x.food && foodRec(x.food)) return;
    if (foodOf(x.name)) return;
    const k = simpleName(x.name);
    if (!k) return;
    const e = seen.get(k) || { name: String(x.name).trim(), n: 0, where: new Set() };
    e.n++; e.where.add(where);
    seen.set(k, e);
  };
  for (const r of live('recipes')) for (const i of ingredientsOf(r)) add(i, 'recipes');
  for (const p of live('pantry')) add(p, 'pantry');
  for (const i of live('shopping')) add(i, 'list');
  return [...seen.values()].sort((a, b) => b.n - a.n || a.name.localeCompare(b.name, getLang()));
}

function foodsSettings() {
  const unknown = unknownFoodNames();
  const own = live('foods').filter((f) => f.id.startsWith('u_'));
  const extra = live('foods').filter((f) => !f.id.startsWith('u_') && (f.alt || []).length && foodRec(f.id));
  const where = (w) => [...w].map((x) => t(`foodsIn_${x}`)).join(', ');
  return `
  <p class="hint">${esc(t('foodsPageHint'))}</p>
  <h2>${esc(t('foodsUnknown'))} <small>${unknown.length}</small></h2>
  ${unknown.length ? `<ul class="list food-unknown">${unknown.slice(0, 150).map((u) => `<li><span class="fu-name">${esc(u.name)} <small>${u.n > 1 ? `×${u.n} · ` : ''}${esc(where(u.where))}</small></span>
    <span class="fu-acts"><button type="button" class="btn small" data-action="fu-link" data-value="${esc(u.name)}">${esc(t('foodsLink'))}</button><button type="button" class="btn small ghost" data-action="fu-new" data-value="${esc(u.name)}">${esc(t('foodsNew'))}</button></span></li>`).join('')}</ul>`
    : emptyState({ size: 'small', icon: 'check', tone: 'green', title: t('foodsAllKnown'), text: t('foodsAllKnownLong') })}
  <h2>${esc(t('foodsOwn'))} <small>${own.length}</small></h2>
  ${own.length ? `<ul class="list food-own">${own.map((f) => `<li><span>${deptIcon(f.dept || 'other')} ${esc(foodName(f.id, getLang()) || f.it || f.de || f.en)}${(f.alt || []).length ? ` <small>${esc(f.alt.join(', '))}</small>` : ''}</span><button type="button" class="icon" data-action="fu-del" data-id="${esc(f.id)}" aria-label="${esc(t('delete'))}">✕</button></li>`).join('')}</ul>` : `<p class="hint small">${esc(t('foodsOwnNone'))}</p>`}
  <h2>${esc(t('foodsExtra'))} <small>${extra.reduce((n, f) => n + f.alt.length, 0)}</small></h2>
  ${extra.length ? `<ul class="list food-extra">${extra.map((f) => `<li><span>${deptIcon(foodRec(f.id).dept)} ${esc(foodName(f.id, getLang()))}</span><span class="tags">${f.alt.map((a, i) => `<span class="tag">${esc(a)}<button type="button" class="tag-x" data-action="fu-alt-x" data-id="${esc(f.id)}" data-i="${i}" aria-label="${esc(t('remove'))}">×</button></span>`).join('')}</span></li>`).join('')}</ul>` : `<p class="hint small">${esc(t('foodsExtraNone'))}</p>`}`;
}

/** "Collega a…": which food a name is, from now on everywhere (an extra name in data/foods.json). */
function openFoodLink(name) {
  const st = { food: null, pinned: false, choice: null };
  openModal(`<h2>${esc(name)}</h2><p class="hint small">${esc(t('foodsLinkHint'))}</p>${foodFieldHtml(st, name)}
    <div class="button-row"><button class="btn primary" value="ok">${esc(t('save'))}</button><button class="btn ghost" value="cancel" formnovalidate>${esc(t('cancel'))}</button></div>`, () => {
    if (st.choice === 'pick') addFoodName(st.food, name);
    else if (st.choice === 'new') newUserFood(name, categorize(name));
    changed();
    render();
  }, { sheet: true });
  const ff = modal.querySelector('#food-field');
  wireFoodField(ff, st, () => name);
  modal.onclick = (e) => { foodFieldClick(e, st, ff, () => name); };
  ff.querySelector('[data-ff=open]').click();
}

/** A food of your own, named in up to three languages. */
function openNewFood(name) {
  const lang = getLang();
  openModal(`<h2>✨ ${esc(t('foodsNew'))}</h2>
    ${['it', 'de', 'en'].map((l) => `<label>${esc(LANGS[l])}<input name="n_${l}" value="${l === lang ? esc(name) : ''}" ${l === lang ? 'required' : ''} autocomplete="off"></label>`).join('')}
    <label>${esc(t('department'))}<select name="dept">${DEPTS.map((c) => `<option value="${c.id}" ${c.id === deptOf({ name }) ? 'selected' : ''}>${c.icon} ${esc(t(`cat_${c.id}`))}</option>`).join('')}</select></label>
    <p class="hint small">${esc(t('foodsNewHint'))}</p>
    <div class="button-row"><button class="btn primary" value="ok">${esc(t('save'))}</button><button class="btn ghost" value="cancel" formnovalidate>${esc(t('cancel'))}</button></div>`, (form) => {
    const id = `u_${uid().slice(0, 8)}`;
    const rec = { id, dept: form.dept.value, alt: [] };
    for (const l of ['it', 'de', 'en']) { const v = form[`n_${l}`].value.trim(); if (v) rec[l] = v; }
    upsert('foods', rec, { silent: true });
    refreshUserFoods();
    changed();
    render();
  }, { sheet: true });
}

// ---------- which food: the "Correggi" field (item sheet, product sheet, ingredient sheet, Ingredienti) ----------
// One job, one place (v42): correcting a food always teaches the dictionary (data/foods.json), so the
// same name is that food everywhere. Nothing is pinned to a single item any more; older pins still count.

// st: { food, pinned, choice: null | 'pick' | 'new' }
function foodState(rec) { return { food: rec ? (rec.foodPinned && !rec.food ? null : foodOfItemSafe(rec)) : null, pinned: Boolean(rec?.foodPinned), choice: null }; }
function foodOfItemSafe(rec) { const id = rec.food && foodRec(rec.food) ? foodRec(rec.food).id : (rec.foodPinned ? null : foodOf(rec.name)); return id; }
function foodLabelHtml(id) {
  if (!id) return `<span class="ff-none">${esc(t('unknownFood'))}</span>`;
  const r = foodRec(id);
  return `${deptIcon(r.dept)} ${esc(foodName(id, getLang()))}`;
}
function foodFieldHtml(st, name) {
  return `<div class="sl-field food-field" id="food-field"><span>${esc(t('foodLabel'))}</span>
    <div class="ff-row"><span class="ff-cur">${foodLabelHtml(st.food)}</span>
      <button type="button" class="ff-btn link-btn" data-ff="open">${esc(t('notThis'))}</button></div>
    <div class="ff-pick" hidden>
      <p class="hint small ff-hint">${esc(t('foodFixHint', name || '…'))}</p>
      <input class="ff-q" id="ff-q" placeholder="${esc(t('searchFoodPh'))}" autocomplete="off" enterkeyhint="search" aria-label="${esc(t('searchFoodPh'))}">
      <ul class="ff-res"></ul>
      <div class="ff-more"><button type="button" class="sl-chip dashed" data-ff="new">${esc(t('newFood', name || ''))}</button></div>
    </div></div>`;
}
function foodResultsHtml(q) {
  const lang = getLang();
  return searchFoods(q, lang, 12).map((r) => `<li><button type="button" data-ff="pick" data-id="${esc(r.id)}">${deptIcon(r.dept)} ${esc(foodName(r.id, lang))} <small>${esc([r.it, r.de, r.en].filter((x) => x && x !== foodName(r.id, lang)).join(' · '))}</small></button></li>`).join('')
    || `<li class="hint small">${esc(t('noFoodMatch'))}</li>`;
}
/** Handles clicks inside the food field; true when the click was its own. */
function foodFieldClick(e, st, root, getName) {
  const b = e.target.closest('[data-ff]');
  if (!b || !root.contains(b)) return false;
  const pick = root.querySelector('.ff-pick');
  const act = b.dataset.ff;
  if (act === 'open') {
    pick.hidden = !pick.hidden;
    if (!pick.hidden) {
      const nm = getName();
      const q = pick.querySelector('.ff-q'); q.value = nm;
      pick.querySelector('.ff-hint').textContent = t('foodFixHint', nm || '…');
      pick.querySelector('[data-ff=new]').textContent = t('newFood', nm);
      pick.querySelector('.ff-res').innerHTML = foodResultsHtml(q.value); q.focus(); q.select();
    }
    return true;
  }
  if (act === 'pick') { st.food = b.dataset.id; st.choice = 'pick'; }
  if (act === 'new') { st.food = null; st.choice = 'new'; st.newName = getName(); }
  root.querySelector('.ff-cur').innerHTML = st.choice === 'new'
    ? `✨ ${esc(t('newFoodShort', st.newName))}`
    : foodLabelHtml(st.food);
  pick.hidden = true;
  return true;
}
function wireFoodField(root, st, getName) {
  const q = root.querySelector('.ff-q');
  q.addEventListener('input', () => { root.querySelector('.ff-res').innerHTML = foodResultsHtml(q.value); });
  q.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); root.querySelector('.ff-res [data-ff=pick]')?.click(); } });
}
/** The name as an extra name of a food (data/foods.json), so it's recognised everywhere, in both apps. */
function addFoodName(id, name) {
  const n = String(name || '').trim();
  if (!id || !n || foodOf(n) === id) return;
  const rec = get('foods', id) || { id, alt: [] };
  if ((rec.alt || []).some((a) => simpleName(a) === simpleName(n))) return;
  upsert('foods', { ...rec, alt: [...(rec.alt || []), n] }, { silent: true });
  refreshUserFoods();
}
function newUserFood(name, dept) {
  const id = `u_${uid().slice(0, 8)}`;
  upsert('foods', { id, [getLang()]: String(name).trim(), dept: dept && dept !== 'other' ? dept : 'other', alt: [] }, { silent: true });
  refreshUserFoods();
  return id;
}
/** The record with the food the person chose in the field (or, without a choice, refreshed after a rename). */
function applyFoodChoice(rec, st, newName, dept, oldName = rec.name) {
  const out = { ...rec };
  // a correction goes into the dictionary; the item then simply follows it (an older pin is dropped)
  if (st.choice === 'pick') { addFoodName(st.food, newName); out.food = st.food; delete out.foodPinned; return out; }
  if (st.choice === 'new') { out.food = newUserFood(st.newName || newName, dept); delete out.foodPinned; return out; }
  return newName !== oldName ? refood(out, newName) : out;
}

// ---------- tag settings ----------

function autoTagIds() {
  return [...AUTO_TAGS, ...tagDefs().filter((d) => d.custom).map((d) => d.id)];
}
// origin tags: every continent, then the countries found in the recipes (or given keywords/switched off)
function originTagIds(auto) {
  const countries = new Set([...auto.keys(), ...tagDefs().filter((d) => !d.deleted).map((d) => d.id)].filter((id) => id.startsWith('geo_')));
  return [...CONTINENTS.map((c) => `cont_${c}`),
    ...[...countries].sort((a, b) => (auto.get(b) || 0) - (auto.get(a) || 0) || autoLabel(a).localeCompare(autoLabel(b), getLang()))];
}

function tagCounts() {
  // count as if every tag were switched on, so a disabled tag still shows how many it would cover
  const defs = tagDefs().map((d) => ({ ...d, enabled: true }));
  const auto = new Map();
  const own = new Map();
  for (const r of live('recipes')) {
    for (const a of autoTags(r, defs)) auto.set(a, (auto.get(a) || 0) + 1);
    for (const m of r.tags || []) if (m) own.set(m, (own.get(m) || 0) + 1);
  }
  return { auto, own };
}

function tagSettings() {
  const { auto, own } = tagCounts();
  const row = (id) => {
    const d = tagDef(id) || {};
    const on = d.enabled !== false;
    const kw = (d.keywords || []).join(', ');
    return `<li class="tagdef ${on ? '' : 'off'}">
      <label class="switch" title="${esc(t(on ? 'tagOn' : 'tagOff'))}"><input type="checkbox" id="tagdef-${esc(id)}" data-tagdef="${esc(id)}" ${on ? 'checked' : ''}><span></span></label>
      <div class="tagdef-main">
        <span class="tagdef-name">${esc(autoLabel(id))}</span>${d.custom ? '' : ''}
        <small>${esc(t('nRecipes', auto.get(id) || 0))}${kw ? ` · ${esc(t('tagKeywordsShort'))}: ${esc(kw)}` : ''}</small>
      </div>
      ${pinBtn(`auto:${id}`, autoLabel(id))}
      <button type="button" class="btn small ghost" data-action="tagdef-edit" data-value="${esc(id)}" aria-label="${esc(t('editTag'))}">✎</button>
    </li>`;
  };
  const ownTags = [...own.entries()].sort((a, b) => a[0].localeCompare(b[0], getLang()));
  // each group folds away (v37); what's open is remembered while you're in Settings
  const grp = (key, title, n, body) => `<details class="tag-group" data-group="${key}" ${ui.tagOpen?.[key] ? 'open' : ''}><summary><span>${esc(title)}</span><small>${n}</small></summary>${body}</details>`;
  const autos = autoTagIds();
  const origins = originTagIds(auto);
  return `
  <p class="hint">${esc(t('tagsHint'))}</p>
  ${grp('auto', t('autoTagsTitle'), autos.length, `<ul class="tagdefs" id="tagdefs">${autos.map(row).join('')}</ul>
  <button type="button" class="btn" data-action="tagdef-new">+ ${esc(t('newAutoTag'))}</button>`)}
  ${grp('origin', t('originTagsTitle'), origins.length, `<p class="hint small">${esc(t('originTagsHint'))}</p>
  <ul class="tagdefs" id="origintags">${origins.map(row).join('')}</ul>`)}
  ${grp('own', t('ownTagsTitle'), ownTags.length, `${ownTags.length ? `<ul class="tagdefs" id="owntags">${ownTags.map(([name, n]) => `<li class="tagdef">
      <div class="tagdef-main"><span class="tagdef-name">${esc(name)}</span><small>${esc(t('nRecipes', n))}</small></div>
      ${pinBtn(name, name)}
      <button type="button" class="btn small ghost" data-action="owntag-rename" data-value="${esc(name)}" aria-label="${esc(t('renameTag'))}">✎</button>
      <button type="button" class="btn small ghost danger" data-action="owntag-delete" data-value="${esc(name)}" aria-label="${esc(t('delete'))}">×</button>
    </li>`).join('')}</ul>` : `<p class="hint">${esc(t('noOwnTags'))}</p>`}`)}`;
}

function pinBtn(tg, label) {
  const on = isPinned(tg);
  return `<button type="button" class="btn small ghost pin ${on ? 'on' : ''}" data-action="pin-toggle" data-value="${esc(tg)}" aria-pressed="${on}" aria-label="${esc(t(on ? 'unpinTag' : 'pinTag', label))}" title="${esc(t(on ? 'unpinTag' : 'pinTag', label))}">📌</button>`;
}

function splitKeywords(text) {
  return [...new Set(String(text || '').split(/[,;\n]/).map((x) => x.trim()).filter(Boolean))];
}

function saveTagDef(id, patch) {
  const d = tagDef(id) || { id };
  upsert('tagdefs', { ...d, ...patch, id }, { silent: true });
  changed();
}

function deleteTagDef(d, builtIn) {
  if (!builtIn) unpin(`auto:${d.id}`);
  remove('tagdefs', d.id);
  for (const r of live('recipes').filter((x) => (x.hiddenTags || []).includes(d.id))) {
    upsert('recipes', { ...r, hiddenTags: r.hiddenTags.filter((x) => x !== d.id) }, { silent: true });
  }
  changed();
}

function openTagDefEdit(id) {
  const isNew = !id;
  const d = isNew ? { id: `c_${uid()}`, custom: true, enabled: true, keywords: [] } : (tagDef(id) || { id });
  const builtIn = !d.custom;
  openModal(`
    <h2>${esc(t(isNew ? 'newAutoTag' : 'editTag'))}</h2>
    <label>${esc(t('tagName'))}<input name="label" id="tagdef-label" value="${esc(builtIn ? (d.label || '') : (d.name || ''))}" ${builtIn ? `placeholder="${esc(originLabel(d.id) || t(`tag_${d.id}`))}"` : 'required'} autocomplete="off"></label>
    <label>${esc(t('tagKeywords'))}<textarea name="keywords" rows="3" placeholder="${esc(t('tagKeywordsPh'))}">${esc((d.keywords || []).join(', '))}</textarea>
      <small>${esc(t(builtIn ? 'tagKeywordsHintAuto' : 'tagKeywordsHint'))}</small></label>
    <label class="check"><input type="checkbox" name="enabled" ${d.enabled !== false ? 'checked' : ''}> ${esc(t('tagOn'))}</label>
    <div class="button-row">
      <button class="btn primary" value="ok">${esc(t('save'))}</button>
      <button class="btn" value="cancel" formnovalidate>${esc(t('cancel'))}</button>
      ${builtIn && (d.label || (d.keywords || []).length || d.enabled === false) ? `<button class="btn ghost" value="delete" formnovalidate>${esc(t('tagReset'))}</button>` : ''}
      ${!builtIn && !isNew ? `<button class="btn danger" value="delete" formnovalidate>${esc(t('delete'))}</button>` : ''}
    </div>`, (form, action) => {
    if (action === 'delete') {
      if (!builtIn) {
        askConfirm({ text: t('confirmDeleteTag', d.name), ok: t('delete'), danger: true }).then((ok) => { if (ok) deleteTagDef(d, builtIn); });
        return;
      }
      deleteTagDef(d, builtIn);
      return;
    }
    const label = form.label.value.trim();
    const keywords = splitKeywords(form.keywords.value);
    const enabled = form.enabled.checked;
    if (builtIn) saveTagDef(d.id, { label, keywords, enabled });
    else {
      if (!label) return;
      saveTagDef(d.id, { custom: true, name: label, keywords, enabled });
    }
  });
}

function sameTag(a, b) { return String(a).toLocaleLowerCase() === String(b).toLocaleLowerCase(); }

function renameOwnTag(from, to) {
  renamePin(from, to);
  for (const r of live('recipes')) {
    if (!(r.tags || []).includes(from)) continue;
    const tags = [];
    for (const x of r.tags.map((x) => (x === from ? to : x))) if (x && !tags.some((y) => sameTag(x, y))) tags.push(x);
    upsert('recipes', { ...r, tags }, { silent: true });
  }
  changed();
}

function openOwnTagRename(name) {
  openModal(`
    <h2>${esc(t('renameTag'))}</h2>
    <label>${esc(t('tagName'))}<input name="name" id="owntag-name" required value="${esc(name)}" autocomplete="off"></label>
    <p class="hint">${esc(t('renameTagHint'))}</p>
    <div class="button-row">
      <button class="btn primary" value="ok">${esc(t('save'))}</button>
      <button class="btn" value="cancel" formnovalidate>${esc(t('cancel'))}</button>
    </div>`, (form) => {
    const to = form.name.value.trim().replace(/\s+/g, ' ');
    if (to && to !== name) renameOwnTag(name, to);
  });
}

// ---------- rendering ----------

function renderShell() {
  renderShellFrame();
  updateSyncBadge();
}


function render() {
  const r = route();
  if (ui.lowPrompt && ui.lowPrompt.route !== r.name) closeLowPrompt(); // v55: the prompt belongs to the screen it came up on; the Dispensa card keeps the rest
  if (r.name === 'suggest') { // "Cosa cucino?" became the Con la dispensa switch (v34)
    ui.withPantry = true;
    saveSettings({ recipeSeg: 'all' });
    location.replace(currentFolderId() ? folderHref(currentFolderId()) : '#/recipes');
    return;
  }
  if (r.name === 'import') { // the Import tab became the "+" sheet (v33)
    saveSettings({ recipeSeg: 'try' });
    location.replace('#/recipes');
    setTimeout(() => openSheet('add'), 60);
    return;
  }
  if (r.name !== 'pantry') pRankHold.clear();
  setActiveTab(r.name);
  let html;
  switch (r.name) {
    case 'recipe': html = viewRecipe(r.id); break;
    case 'folder': html = wideWrap('recipes', viewRecipes()); break;
    case 'putaway': html = viewPutAway(); break;
    case 'edit': html = viewEdit(r.id); break;
    case 'list': html = wideWrap('list', viewList()); break;
    case 'pantry': html = wideWrap('pantry', viewPantry()); break;
    case 'settings': html = viewSettings(r.id, r.sub); break;
    default: html = wideWrap('recipes', viewRecipes());
  }
  view.classList.toggle('is-wide', html.startsWith('<div class="tri"'));
  paint(view, html, (v) => { hydrate(v); updatePantryBadge(); });
  if (r.name === 'edit') afterEditRender();
  updateSyncBadge();
  refreshSheet();
}

// Background changes shouldn't wipe a form the user is typing in.
function renderIfSafe() {
  // never swap the page under a finger: the tap would be lost; redraw right after it instead
  if (isDragging() || ui.pointerDown) { ui.renderLater = true; return; }
  const r = route();
  if (r.name === 'edit' || (r.name === 'settings' && r.id) || r.name === 'putaway' || modal.open) return; // the Settings index may redraw
  render();
}

// ---------- dialogs ----------

function openModal(html, onSubmit, { sheet = false } = {}) {
  modal.classList.toggle('sheet', sheet); // bottom sheet on phones
  ui.sheet = null;
  modal.onsubmit = null;
  modal.onchange = null;
  modal.onclick = null;
  modal.oninput = null;
  modal.innerHTML = `<form method="dialog" class="form">${html}</form>`;
  const form = modal.querySelector('form');
  form.addEventListener('submit', (e) => {
    const submitter = e.submitter;
    if (submitter && submitter.value === 'cancel') return;
    if (submitter && submitter.value === 'delete') { onSubmit(form, 'delete'); return; }
    onSubmit(form, 'ok');
  });
  if (!modal.open) modal.showModal();
}

modal.addEventListener('close', () => {
  // a new dialog may already have been opened before this event arrived
  if (!modal.open) { modal.innerHTML = ''; modal.onchange = null; modal.onclick = null; modal.oninput = null; modal.onsubmit = null; ui.sheet = null; ui.addFlow = false; modal.classList.remove('sheet'); }
  // the edit form holds unsaved typing: only refresh its photos
  if (route().name === 'edit') refreshPhotoStrip(); else render();
});

function openAddToList(r) {
  const n = servingsFor(r);
  const draw = (usePantry) => {
    const plan = planForRecipe(r, n, usePantry);
    return `<h2>${esc(t('addToListTitle', n))}</h2>
    <label class="check"><input type="checkbox" name="usePantry" ${usePantry ? 'checked' : ''}> ${esc(t('usePantry'))}</label>
    <ul class="plan">${plan.map((p) => `<li><label class="check">
      <input type="checkbox" name="i${p.idx}" ${p.covered ? '' : 'checked'}>
      <span><span class="q">${esc(qtyText(p.covered ? p.need : p.buy, p.unit))}</span> ${esc(p.name)}
      ${p.have ? `<small>${esc(p.covered ? t('haveEnough') : `${t('inPantry')}: ${qtyText(num(p.have.qty) || 0, p.have.unit)}`)}</small>` : ''}</span>
    </label></li>`).join('')}</ul>
    <div class="button-row">
      <button class="btn primary" value="ok">🛒 ${esc(t('addToList'))}</button>
      <button class="btn" value="cancel" formnovalidate>${esc(t('cancel'))}</button>
    </div>`;
  };
  let usePantry = live('pantry').length > 0;
  openModal(draw(usePantry), (form) => {
    const plan = planForRecipe(r, n, form.usePantry.checked);
    let count = 0;
    for (const p of plan) {
      if (!form[`i${p.idx}`]?.checked) continue;
      addToShopping({ name: p.name, qty: p.covered ? p.need : p.buy, unit: p.unit, note: p.note, food: p.food, foodPinned: p.foodPinned }, r.title);
      count++;
    }
    changed();
    toast(t('addedToList', count));
  });
  modal.onchange = (e) => {
    if (e.target.name !== 'usePantry') return;
    usePantry = e.target.checked;
    modal.querySelector('form').innerHTML = draw(usePantry);
  };
}

// The product sheet: the list's item sheet look, plus how it's counted, expiry, threshold and barcodes
function openPantryEdit(p) { if (p) openProductSheet({ pantryId: p.id }); }

// ---------- v50: one sheet for a product wherever it is: on the list, in the cart, at home ----------
// Opened from a list row, the cart or a pantry row. Tabs show where the product is; the part for that place
// below them; then what holds everywhere (department, shops, note), written to every copy that exists.
function counterpartItem(prod) {
  const all = live('shopping');
  return get('shopping', `low_${prod.id}`) && !get('shopping', `low_${prod.id}`).deleted ? get('shopping', `low_${prod.id}`)
    : all.find((i) => i.pantryId === prod.id && !i.checked) || all.find((i) => !i.checked && sameFood(i, prod))
    || all.find((i) => i.pantryId === prod.id) || all.find((i) => sameFood(i, prod)) || null;
}
function openProductSheet({ listId = null, pantryId = null } = {}) {
  let item = listId ? get('shopping', listId) : null;
  let prod = pantryId ? get('pantry', pantryId) : null;
  if (!item && !prod) return;
  if (item && !prod) prod = (item.pantryId && get('pantry', item.pantryId)) || findPantry(item) || null;
  if (prod && !item) item = counterpartItem(prod);
  if (prod?.deleted) prod = null;
  const opened = listId ? 'item' : 'prod';
  const start = opened === 'item' ? item : prod;
  const S = {
    at: opened === 'prod' ? 'home' : item.checked ? 'cart' : 'list',
    list: item ? { qty: item.qty ?? '', unit: item.unit || '' } : null,
    home: null,
    startCat: opened === 'item' ? shopCat(item) : deptOf(prod),
    shops: [...((start.shops && start.shops.length ? start.shops : (opened === 'item' ? prod?.shops : item?.shops)) || [])],
    note: start.note || (opened === 'item' ? prod?.note : item?.note) || '',
  };
  const homeDraft = (x) => ({ track: isLevel(x) ? 'level' : 'qty', level: levelOf(x), qty: x.qty ?? '', unit: x.unit || '', min: x.min ?? '', target: x.target ?? '',
    expires: x.expires || '', remindDays: x.remindDays ?? '', place: PLACES.includes(x.place) ? x.place : '', codes: [...codesOf(x)] });
  if (prod) S.home = homeDraft(prod);
  const fst = foodState(start);
  const startName = start.name;
  const units = (cur) => (UNITS.includes(cur || '') ? UNITS : [...UNITS, cur]);
  const unitSel = (cur) => `<select name="unit">${units(cur).map((u) => `<option value="${esc(u)}" ${u === (cur || '') ? 'selected' : ''}>${esc(u === '' ? '—' : unitOptionLabel(u))}</option>`).join('')}</select>`;
  const radio = (name, value, label, on) => `<label class="lvl ${on ? 'on' : ''}"><input type="radio" name="${name}" value="${value}" ${on ? 'checked' : ''}><span>${esc(label)}</span></label>`;
  const qtyLabel = (q, u) => qtyText(num(q) || 0, u) || '';
  const tabs = () => {
    const homeSub = prod ? `${placeName(S.home.place || guessPlace(prod))} · ${S.home.track === 'level' ? t(`level_${S.home.level}`) : qtyLabel(S.home.qty, S.home.unit) || '0'}` : '—';
    const T = [
      ['list', t('psAtList'), item && !item.checked ? qtyLabel(S.list.qty, S.list.unit) || '✓' : '—'],
      ['cart', t('psAtCart'), item && item.checked ? qtyLabel(S.list.qty, S.list.unit) || '✓' : '—'],
      ['home', t('psAtHome'), homeSub],
    ];
    return T.map(([k, label, sub]) => `<button type="button" role="tab" class="ps-tab ${k === S.at ? 'on' : ''}" aria-selected="${k === S.at}" data-action="ps-at" data-value="${k}"><span>${esc(label)}</span><small>${esc(sub)}</small></button>`).join('');
  };
  const ctxHtml = () => {
    if (S.at === 'list' || S.at === 'cart') {
      if (!item) return `<p class="hint">${esc(t('psNotOnList'))}</p><button type="button" class="btn" data-action="ps-tolist">🛒 ${esc(t('psAddToList'))}</button>`;
      if (S.at === 'list' && item.checked) return `<p class="hint">${esc(t('psInCartNow'))}</p><button type="button" class="btn" data-action="ps-uncheck">${esc(t('psBackToList'))}</button>`;
      if (S.at === 'cart' && !item.checked) return `<p class="hint">${esc(t('psNotInCart'))}</p><button type="button" class="btn" data-action="ps-check">${esc(t('psToCart'))}</button>`;
      const origin = item.auto ? t('itemFromPantry') : (item.sources || []).length ? t('forRecipes', item.sources.join(', ')) : '';
      return `<div class="sl-two">
          <label class="sl-field">${esc(t(S.at === 'cart' ? 'psTaken' : 'quantity'))}<span class="sl-stepper">
            <button type="button" data-action="sl-qty-dec" aria-label="−">−</button>
            <input name="qty" inputmode="decimal" value="${esc(S.list.qty)}">
            <button type="button" data-action="sl-qty-inc" aria-label="+">+</button></span></label>
          <label class="sl-field">${esc(t('unit'))}${unitSel(S.list.unit)}</label>
        </div>
        ${origin ? `<p class="sl-hint">${esc(origin)}</p>` : ''}
        ${S.at === 'cart' ? `<p class="sl-hint">${esc(t('psCartHint'))}</p>` : ''}`;
    }
    if (!prod) return `<p class="hint">${esc(t('psNotHome'))}</p><button type="button" class="btn" data-action="ps-tohome">📦 ${esc(t('psPutHome'))}</button>`;
    const H = S.home; const level = H.track === 'level';
    const curPlace = H.place || guessPlace(prod);
    return `<div class="sl-field"><span>${esc(t('placeLabel'))}</span>
        <div class="lvl-seg place-seg" role="radiogroup" aria-label="${esc(t('placeLabel'))}">${PLACES.map((k) => radio('place', k, placeName(k), k === curPlace)).join('')}</div>
        ${H.place ? '' : `<small class="sl-hint">${esc(t('placeGuessHint'))}</small>`}</div>
      <div class="sl-field"><span>${esc(t('trackLabel'))}</span>
        <div class="lvl-seg track-seg" role="radiogroup" aria-label="${esc(t('trackLabel'))}">${radio('track', 'qty', t('track_qty'), !level)}${radio('track', 'level', t('track_level'), level)}</div>
        <small class="sl-hint">${esc(t('trackHint'))}</small></div>
      <div class="p-level-fields" ${level ? '' : 'hidden'}>
        <div class="sl-field"><span>${esc(t('levelLabel'))}</span>
          <div class="lvl-seg" role="radiogroup" aria-label="${esc(t('levelLabel'))}">${LEVELS.map((l) => radio('level', l, t(`level_${l}`), l === H.level)).join('')}</div>
          <small class="sl-hint">${esc(t('levelHint'))}</small></div>
      </div>
      <div class="p-qty-fields" ${level ? 'hidden' : ''}>
        <div class="sl-two">
          <label class="sl-field">${esc(t('psHave'))}<span class="sl-stepper">
            <button type="button" data-action="pq-dec" aria-label="−">−</button>
            <input name="qty" inputmode="decimal" value="${esc(H.qty)}">
            <button type="button" data-action="pq-inc" aria-label="+">+</button></span></label>
          <label class="sl-field">${esc(t('unit'))}${unitSel(H.unit)}</label>
        </div>
        <div class="sl-two">
          <label class="sl-field">${esc(t('minQty'))}<input name="min" inputmode="decimal" value="${esc(H.min)}"></label>
          <label class="sl-field">${esc(t('target'))}<input name="target" inputmode="decimal" value="${esc(H.target)}"></label>
        </div>
        <small class="sl-hint">${esc(t('minHint'))} ${esc(t('targetHint'))}</small>
      </div>
      <div class="sl-two">
        <label class="sl-field">${esc(t('expires'))}<input name="expires" type="date" value="${esc(H.expires)}"></label>
        <label class="sl-field">${esc(t('remindBefore'))}<input name="remindDays" type="number" min="0" step="1" inputmode="numeric" value="${esc(H.remindDays)}" placeholder="${esc(remindDefault())}"></label>
      </div>
      <small class="sl-hint">${esc(t('remindHint', remindDefault()))}</small>
      <div class="sl-field"><span>${esc(t('barcodes'))}</span><div class="code-row" id="code-row">${codesHtml()}</div></div>`;
  };
  const codesHtml = () => `${(S.home?.codes || []).map((c, i) => `<span class="tag">🏷️ ${esc(c)}<button type="button" class="tag-x" data-action="code-remove" data-i="${i}" aria-label="${esc(t('remove'))}">×</button></span>`).join('')}
    <button type="button" class="btn small" data-action="code-add">📷 ${esc(t('linkBarcode'))}</button>`;
  const shopList = () => shopsSorted().map((x) => ({ id: x.id, name: x.name }));
  const delLabel = () => t(S.at === 'home' ? 'psDelHome' : S.at === 'cart' ? 'psDelCart' : 'psDelList');
  const canDelete = () => (S.at === 'home' ? Boolean(prod) : Boolean(item) && (S.at === 'cart') === Boolean(item.checked));

  openModal(`
    <h2 class="sl-title">${esc(startName)}</h2>
    <div class="sl-sheet ps-sheet p-sheet">
      <label class="sl-field">${esc(t('name'))}<input name="name" required value="${esc(startName)}" autocomplete="off"></label>
      ${foodFieldHtml(fst, startName)}
      <div class="ps-tabs" role="tablist" aria-label="${esc(t('psWhere'))}" id="ps-tabs">${tabs()}</div>
      <div class="ps-ctx" id="ps-ctx">${ctxHtml()}</div>
      <h3 class="ps-h">${esc(t('psEverywhere'))}</h3>
      <label class="sl-field">${esc(t('department'))}<select name="cat">${DEPTS.map((c) => `<option value="${esc(c.id)}" ${c.id === S.startCat ? 'selected' : ''}>${c.icon} ${esc(t(`cat_${c.id}`))}</option>`).join('')}</select></label>
      <div class="sl-field"><span>🏪 ${esc(t('itemShops'))}</span>
        <div class="sl-chips" id="sl-shop-chips">${shopChipsHtml(shopList(), S.shops)}
          <span class="sl-newshop"><button type="button" class="sl-chip dashed" data-action="sl-new-shop" aria-expanded="false" aria-controls="ns-panel">+ ${esc(t('newShop'))}</button></span>
        </div>
        ${newShopPanelHtml()}
        <small class="sl-hint">${esc(S.shops.length ? t('psShopsHint') : listLabels().anyShopHint)}</small></div>
      <label class="sl-field">${esc(t('notes'))}<input name="note" value="${esc(S.note)}" autocomplete="off"></label>
      <div class="sl-actions">
        <button type="submit" class="sl-primary" value="ok">${esc(t('save'))}</button>
        <button type="submit" class="sl-cancel" value="cancel" formnovalidate>${esc(t('cancel'))}</button>
        <span class="sl-gap"></span>
        <button type="submit" class="sl-danger" value="delete" formnovalidate id="ps-del" ${canDelete() ? '' : 'hidden'}>${esc(delLabel())}</button>
      </div>
    </div>`, (form, action) => {
    readCtx();
    if (action !== 'delete' && action !== 'cancel' && !panel().hidden && panel().querySelector('#sl-new-shop-name').value.trim()) addShop();
    if (action === 'delete') {
      if (S.at === 'home' && prod) undoableRemove('pantry', prod.id, () => ensureLowItems());
      else if (item) undoableRemove('shopping', item.id);
      return;
    }
    const name = form.name.value.trim() || startName;
    const cat = form.cat.value;
    const note = form.note.value.trim();
    const renamed = name !== startName;
    if (item) {
      const cur = get('shopping', item.id) || item;
      const qtyRaw = String(S.list.qty).trim().replace(',', '.');
      const qty = qtyRaw === '' ? null : Number(qtyRaw);
      const itemName = renamed && fold(cur.name) === fold(startName) ? name : cur.name;
      let next = { ...cur, name: itemName, qty: Number.isFinite(qty) ? qty : null, unit: S.list.unit, note, shops: [...S.shops] };
      if (cat !== S.startCat || cur.cat) next.cat = cat === shopCat({ ...cur, cat: null }) && !cur.cat ? cur.cat : cat;
      if (cat === S.startCat && !cur.cat) delete next.cat;
      next = applyFoodChoice(next, fst, itemName, cat, cur.name);
      upsert('shopping', next, { silent: true });
    }
    if (prod) {
      const cur = get('pantry', prod.id) || prod;
      const H = S.home;
      // a barcode belongs to one product only
      for (const other of live('pantry').filter((x) => x.id !== cur.id && codesOf(x).some((c) => H.codes.includes(c)))) {
        const rest = codesOf(other).filter((c) => !H.codes.includes(c));
        upsert('pantry', { ...other, barcode: rest[0] || null, barcodes: rest }, { silent: true });
      }
      let next = { ...cur };
      const wasLevel = isLevel(cur);
      if (H.track === 'level') next = { ...(wasLevel ? next : setTrack(next, 'level')), level: H.level || 'ok' };
      else if (wasLevel) next = setTrack(next, 'qty');
      if (H.track === 'qty') Object.assign(next, { qty: num(H.qty) ?? 0, unit: H.unit, min: num(H.min), target: num(H.target) });
      const prodName = renamed && fold(cur.name) === fold(startName) ? name : cur.name;
      next = applyFoodChoice(next, fst, prodName, DEPT_IDS.includes(cat) ? cat : deptOf(cur), cur.name);
      const pcat = DEPT_IDS.includes(cat) ? (cat === deptOf({ name: prodName }) && !cur.cat ? null : cat) : (cur.cat ?? null);
      next = { ...next, name: prodName, cat: pcat, barcode: H.codes[0] || null, barcodes: [...H.codes], expires: H.expires || null,
        remindDays: H.remindDays === '' ? null : Math.max(0, parseInt(H.remindDays, 10) || 0), shops: [...S.shops] };
      if (note) next.note = note; else delete next.note;
      if (H.place) next.place = H.place;
      upsert('pantry', next, { silent: true });
      ensureLowItems();
    }
    changed();
  }, { sheet: true });

  // the fields of the part on screen → the drafts (the other parts keep theirs)
  function readCtx() {
    const box = modal.querySelector('#ps-ctx');
    if (!box) return;
    const val = (n) => box.querySelector(`[name=${n}]`)?.value;
    if ((S.at === 'list' || S.at === 'cart') && item && box.querySelector('[name=qty]')) Object.assign(S.list, { qty: val('qty'), unit: val('unit') });
    if (S.at === 'home' && prod && S.home) {
      const pick = (n) => box.querySelector(`input[name=${n}]:checked`)?.value;
      const place = pick('place');
      Object.assign(S.home, { track: pick('track') || S.home.track, level: pick('level') || S.home.level, qty: val('qty') ?? S.home.qty, unit: val('unit') ?? S.home.unit,
        min: val('min') ?? S.home.min, target: val('target') ?? S.home.target, expires: val('expires') ?? S.home.expires, remindDays: val('remindDays') ?? S.home.remindDays });
      if (place && (S.home.place || place !== guessPlace(prod))) S.home.place = place;
    }
  }
  function redraw() {
    modal.querySelector('#ps-tabs').innerHTML = tabs();
    modal.querySelector('#ps-ctx').innerHTML = ctxHtml();
    const del = modal.querySelector('#ps-del');
    del.textContent = delLabel(); del.hidden = !canDelete();
  }
  const ff = modal.querySelector('#food-field');
  const curName = () => modal.querySelector('input[name=name]').value.trim() || startName;
  wireFoodField(ff, fst, curName);
  const refreshChips = () => {
    const box = modal.querySelector('#sl-shop-chips');
    const keep = box.querySelector('.sl-newshop');
    box.innerHTML = shopChipsHtml(shopList(), S.shops);
    box.appendChild(keep);
  };
  // v55.1: "+ Nuovo negozio" opens a small panel (name; address, hours, visit length optional). The shop is saved
  // at once (changed()), so it stays even if the sheet is then cancelled.
  const NS = { hours: 'none', minutes: 30 };
  const panel = () => modal.querySelector('#ns-panel');
  const openNewShop = (open) => {
    const p = panel(); p.hidden = !open;
    modal.querySelector('[data-action=sl-new-shop]').setAttribute('aria-expanded', String(open));
    if (open) { Object.assign(NS, { hours: 'none', minutes: 30 }); p.querySelector('#sl-new-shop-name').value = ''; p.querySelector('#ns-place').value = ''; drawNewShop(); p.querySelector('#sl-new-shop-name').focus(); }
  };
  const drawNewShop = () => {
    const p = panel();
    const nm = p.querySelector('#sl-new-shop-name').value.trim();
    const dup = nm && shopsSorted().find((x) => fold(x.name).trim() === fold(nm));
    p.querySelector('#ns-dup').textContent = dup ? t('shopDup', dup.name) : '';
    p.querySelector('#ns-dup').hidden = !dup;
    for (const b of p.querySelectorAll('[data-action=ns-hours]')) { const on = b.dataset.value === NS.hours; b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); }
    for (const b of p.querySelectorAll('[data-action=ns-min]')) { const on = Number(b.dataset.value) === NS.minutes; b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); }
    p.querySelector('#ns-hours-hint').hidden = NS.hours !== 'other';
    p.querySelector('[data-action=ns-save]').textContent = dup ? t('shopUseExisting', dup.name) : t('shopSave');
  };
  const addShop = () => {
    const p = panel();
    const input = p.querySelector('#sl-new-shop-name');
    const nm = input.value.trim();
    if (!nm) { input.focus(); return false; }
    const existing = shopsSorted().find((x) => fold(x.name).trim() === fold(nm));
    let sid = existing?.id;
    if (!sid) {
      const all = shopsSorted();
      const place = p.querySelector('#ns-place').value.trim();
      sid = uid();
      upsert('shops', { id: sid, name: nm, minutes: NS.minutes, hours: NEW_SHOP_HOURS[NS.hours] ? NEW_SHOP_HOURS[NS.hours].map((h) => ({ ...h, days: [...h.days] })) : [],
        place, link: place ? mapsLink(place) : '', order: all.length ? Math.max(...all.map((x) => x.order || 0)) + 1 : 0 }, { silent: true });
      changed();
      const sh = shopById(sid);
      toast(shopIncomplete(sh) ? t('shopSavedTodo', nm) : t('shopSaved', nm));
    }
    if (!S.shops.includes(sid)) S.shops = [...S.shops, sid];
    openNewShop(false);
    refreshChips();
    return true;
  };
  modal.onchange = (e) => {
    const el = e.target;
    if (!['track', 'level', 'place'].includes(el.name)) return;
    for (const r of modal.querySelectorAll(`input[name=${el.name}]`)) r.closest('.lvl').classList.toggle('on', r.checked);
    if (el.name === 'place' && S.home) S.home.place = el.value;
    if (el.name === 'track') {
      modal.querySelector('.p-level-fields').hidden = el.value !== 'level';
      modal.querySelector('.p-qty-fields').hidden = el.value === 'level';
    }
  };
  modal.onclick = async (e) => {
    if (foodFieldClick(e, fst, ff, curName)) return;
    const b = e.target.closest('[data-action]');
    if (!b) return;
    const act = b.dataset.action;
    if (act === 'ps-at') { readCtx(); S.at = b.dataset.value; redraw(); return; }
    if (act === 'ps-tolist') {
      item = addToShopping({ name: prod.name, qty: null, unit: '', food: prod.food, foodPinned: prod.foodPinned, ...(S.shops.length ? { shops: [...S.shops] } : {}) }, null);
      S.list = { qty: item.qty ?? '', unit: item.unit || '' };
      toast(t('psAddedToList', prod.name)); changed(); S.at = 'list'; redraw(); return;
    }
    if (act === 'ps-check' || act === 'ps-uncheck') {
      item = upsert('shopping', { ...(get('shopping', item.id) || item), checked: act === 'ps-check' }, { silent: true });
      changed(); S.at = act === 'ps-check' ? 'cart' : 'list'; redraw(); return;
    }
    if (act === 'ps-tohome') {
      readCtx();
      prod = kitchen.putAwayRow({ name: item.name, qty: num(S.list.qty) ?? 1, unit: S.list.unit, expires: '', ...foodFields(item.name, item) });
      if (S.shops.length && !(prod.shops || []).length) prod = upsert('pantry', { ...prod, shops: [...S.shops] }, { silent: true });
      S.home = homeDraft(prod);
      toast(t('psPutHomeDone', prod.name)); ensureLowItems(); changed(); S.at = 'home'; redraw(); return;
    }
    if (act === 'sl-new-shop') { openNewShop(panel().hidden); return; }
    if (act === 'ns-save') { addShop(); return; }
    if (act === 'ns-cancel') { openNewShop(false); return; }
    if (act === 'ns-hours') { NS.hours = b.dataset.value; drawNewShop(); return; }
    if (act === 'ns-min') { NS.minutes = Number(b.dataset.value); drawNewShop(); return; }
    if (act === 'sl-pick-shop') {
      const sid = b.dataset.id;
      S.shops = S.shops.includes(sid) ? S.shops.filter((x) => x !== sid) : [...S.shops, sid];
      refreshChips(); return;
    }
    if (act === 'sl-qty-dec' || act === 'sl-qty-inc') {
      const input = modal.querySelector('#ps-ctx input[name=qty]');
      const unit = modal.querySelector('#ps-ctx select[name=unit]').value;
      const cur = Number(String(input.value).replace(',', '.')) || 0;
      const by = stepFor(unit) === 100 && cur < 100 ? 10 : (stepFor(unit) || 1);
      const nq = Math.max(0, round(cur + (act === 'sl-qty-inc' ? 1 : -1) * by));
      input.value = nq ? String(nq) : '';
      return;
    }
    if (act === 'pq-dec' || act === 'pq-inc') {
      const f = modal.querySelector('#ps-ctx input[name=qty]');
      const step = stepFor(modal.querySelector('#ps-ctx select[name=unit]').value);
      f.value = String(Math.max(0, round((num(f.value) || 0) + (act === 'pq-inc' ? step : -step))));
      return;
    }
    if (act === 'code-remove') { S.home.codes.splice(+b.dataset.i, 1); modal.querySelector('#code-row').innerHTML = codesHtml(); return; }
    if (act === 'code-add') {
      const code = await scanBarcode($('#scanner'), tt);
      if (code && !S.home.codes.includes(code)) {
        const owner = live('pantry').find((x) => x.id !== prod.id && hasCode(x, code));
        if (owner) toast(t('barcodeMoved', owner.name));
        S.home.codes.push(code);
        modal.querySelector('#code-row').innerHTML = codesHtml();
      }
    }
  };
  // Enter in the new-shop fields saves the shop, not the product
  for (const f of modal.querySelectorAll('#sl-new-shop-name, #ns-place')) f.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); addShop(); } });
  modal.querySelector('#sl-new-shop-name').addEventListener('input', drawNewShop);
}

// ---------- events ----------

function onViewSubmit(e) {
  const form = e.target;
  e.preventDefault();
  if (form.id === 'import-form') {
    const url = form.url.value.trim();
    form.url.value = '';
    queueImport(url);
  } else if (form.id === 'add-item' || form.id === 'add-pantry') {
    const kind = form.id === 'add-item' ? 'list' : 'pantry';
    const value = form.item.value;
    form.item.value = '';
    addQuick(kind, value);
    form.item.focus();
  } else if (form.id === 'putaway-form') {
    commitPutAway();
  } else if (form.id === 'tag-form') {
    const r = get('recipes', form.dataset.id);
    const tag = form.tag.value.trim().replace(/\s+/g, ' ');
    if (r && tag) {
      const auto = autoTags({ ...r, hiddenTags: [] }, tagDefs()).find((a) => autoLabel(a).toLowerCase() === tag.toLowerCase());
      if (auto) upsert('recipes', { ...r, hiddenTags: (r.hiddenTags || []).filter((x) => x !== auto) }, { silent: true });
      else if (!(r.tags || []).some((x) => x.toLowerCase() === tag.toLowerCase())) upsert('recipes', { ...r, tags: [...(r.tags || []), tag] }, { silent: true });
      changed();
      $('#tag-input')?.focus();
    }
  } else if (form.id === 'online-add-form') {
    const v = $('#online-add').value.trim();
    if (v) { const o = onlineState(); if (!o.extra.includes(v)) o.extra.push(v); if (!o.selected.includes(v)) o.selected.push(v); }
    render();
    $('#online-add')?.focus();
  } else if (form.classList.contains('key-form')) {
    const svc = form.dataset.svc;
    const key = form.key.value.trim();
    if (!key) return;
    ui.keyMsg = null;
    testKey(svc, key).then((r) => {
      if (r === 'ok' || r === 'limit') { setPref(PHOTO_KEYS[svc], key); ui.keyEdit = ''; ui.keyMsg = { svc, r: 'ok' }; changed(); }
      else { ui.keyMsg = { svc, r }; render(); }
    });
  } else if (form.id === 'edit-form') {
    saveRecipe(form);
  } else if (form.id === 'srv-form') {
    saveServer(form);
  } else if (form.id === 'gh-form') {
    saveGithub(form);
  }
}
view.addEventListener('submit', onViewSubmit);

view.addEventListener('sorted', (e) => onSorted(e.detail));
document.addEventListener('pointerdown', () => { ui.pointerDown = true; }, true);
const pointerReleased = () => setTimeout(() => {
  ui.pointerDown = false;
  if (ui.renderLater && !isDragging()) { ui.renderLater = false; if (route().name === 'putaway') render(); else renderIfSafe(); }
}, 50);
document.addEventListener('pointerup', pointerReleased, true);
document.addEventListener('pointercancel', pointerReleased, true);

function onViewChange(e) {
  if (e.target.dataset?.action === 'pl-show') {
    const id = e.target.dataset.id; const h = new Set(placesPref().hidden || []);
    if (e.target.checked) h.delete(id); else h.add(id);
    savePlaces({ hidden: [...h] });
    if (state.settings.pantryPlace === id && !e.target.checked) saveSettings({ pantryPlace: 'all' });
    return;
  }
  const el = e.target;
  if (el.dataset.action === 'sl-toggle') setChecked(el.dataset.id, el.checked);
  if (el.id === 'list-mode' || el.id === 'settings-list-mode') { setListMode(el.value); changed(); render(); return; }
  if (el.dataset.action === 'sl-select' && ui.sel) { if (el.checked) ui.sel.add(el.dataset.id); else ui.sel.delete(el.dataset.id); render(); }
  if (el.dataset.tagdef) saveTagDef(el.dataset.tagdef, { enabled: el.checked });
  if (el.dataset.pa && ui.putaway) {
    const row = ui.putaway.rows[+el.dataset.i];
    row[el.dataset.pa] = el.type === 'checkbox' ? el.checked : el.value;
    if (el.dataset.pa === 'name') { row.pantryId = null; row.cat = null; }
    // leaving a field by tapping a button: redraw after the tap, or the tap would land on a replaced button
    if (ui.pointerDown) ui.renderLater = true; else render();
  }
  if (el.dataset.pref === 'autoPhotos') { setPref('autoPhotos', el.checked); changed(); }
  if (el.dataset.src || el.dataset.site) {
    const cur = onlineSources();
    if (el.dataset.src) cur[el.dataset.src] = el.checked;
    if (el.dataset.site) cur.sites = el.checked ? [...new Set([...cur.sites, el.dataset.site])] : cur.sites.filter((x) => x !== el.dataset.site);
    setPref('onlineSources', cur);
    changed();
    render();
  }
  if (el.id === 'max-missing') { setPref('maxMissing', Math.max(0, Math.min(20, parseInt(el.value, 10) || 0))); changed(); }
  if (el.id === 'people') { setPref('people', +el.value || 0); ui.servings = {}; changed(); }
  if (el.id === 'import-folder') saveSettings({ importFolder: el.value || '' });
  if (el.id === 'sort') { saveSettings({ sort: el.value }); $('#cards').innerHTML = cardsHtml(); hydrate($('#cards')); }
  if (el.id === 'basics' || el.id === 'basics-sheet') { saveSettings({ basics: el.checked }).then(render); }
  if (el.name === 'sourceType') el.closest('.source-fields')?.classList.toggle('is-book', el.value === 'book');
  if (el.dataset.action === 'move-recipe') {
    const r = get('recipes', el.dataset.id);
    upsert('recipes', { ...r, folderId: el.value || null }, { silent: true });
    changed();
    toast(t('movedTo', el.value ? folderOf(el.value).name : t('allRecipes')));
  }
  if (el.id === 'photo-input' && el.files.length && ui.edit) addPhotos([...el.files]);
  if (el.name === 'lang' && el.form?.id === 'lang-form') {
    saveSettings({ lang: el.value }).then(() => { if (thisDevice()) saveDevice({}); });
    applyLang(el.value);
    renderShell();
    render();
  }
  if ((el.name === 'theme' || el.name === 'accent') && el.form?.id === 'look-form') {
    if (el.name === 'theme') applyTheme(el.value); else applyTheme(undefined, el.value);
    return;
  }
  if (el.name === 'lowAction' && el.form?.id === 'low-form') { setPref('lowAction', lowMode(el.value)); ensureLowItems({ quiet: true }); changed(); return; }
  if (el.name === 'remindDays' && el.form?.id === 'remind-form') {
    const v = Math.max(0, parseInt(el.value, 10) || 0);
    saveSettings({ remindDays: v }).then(() => { if (thisDevice()) saveDevice({}); else render(); });
  }
}
view.addEventListener('change', onViewChange);

function onViewInput(e) {
  if (e.target.dataset.pa && ui.putaway && e.target.type !== 'checkbox') ui.putaway.rows[+e.target.dataset.i][e.target.dataset.pa] = e.target.value;
  editInput(e);
  // searching the shopping list: not saved, lasts while the screen is open
  if (e.target.id === 'shop-q') { ui.listQ = e.target.value; render(); return; }
  if (e.target.id === 'pantry-q') { pRankHold.clear(); ui.pantryQ = e.target.value; render(); return; }
  if (e.target.id === 'search') {
    ui.search = e.target.value;
    $('#cards').innerHTML = cardsHtml();
    hydrate($('#cards'));
  }
}
view.addEventListener('input', onViewInput);

// the ✕ in the list's search: keep the phone's keyboard open; Esc does the same as ✕
view.addEventListener('pointerdown', (e) => { if (e.target.closest('.search-clear')) e.preventDefault(); });
view.addEventListener('focusout', editFocusOut);
view.addEventListener('keydown', (e) => {
  if (editKeydown(e)) return;
  if (e.key === 'Escape' && (e.target.id === 'shop-q' || e.target.id === 'pantry-q') && e.target.value) {
    e.preventDefault();
    if (e.target.id === 'shop-q') ui.listQ = ''; else ui.pantryQ = '';
    e.target.value = '';
    render();
    document.getElementById(e.target.id)?.focus({ preventScroll: true });
  }
});

function onViewClick(e) {
  if (isWide() && ['recipes', 'folder'].includes(route().name)) {
    const a = e.target.closest('.mid a.rrow, .mid a.card');
    if (a && !e.metaKey && !e.ctrlKey && !e.shiftKey) {
      e.preventDefault();
      ui.preview = decodeURIComponent(a.getAttribute('href').split('/').pop());
      ui.ctxAdd = false;
      render();
      return;
    }
  }
  const btn = e.target.closest('[data-action]');
  if (!btn || btn.dataset.action === 'sl-toggle' || (btn.dataset.action === 'sl-select' && btn.tagName === 'INPUT')) return;
  if (editClick(btn)) return;
  const { action, id } = btn.dataset;
  switch (action) {
    case 'srv-dec':
    case 'srv-inc': {
      const r = get('recipes', id);
      const n = servingsFor(r);
      ui.servings[id] = Math.max(1, n + (action === 'srv-inc' ? 1 : -1));
      render();
      break;
    }
    case 'to-list': openAddToList(get('recipes', id)); break;
    case 'cooked': {
      const r = get('recipes', id);
      const n = servingsFor(r);
      askConfirm({ text: t('cookedConfirm', n), ok: t('cooked') }).then((ok) => {
        if (!ok) return;
        const wasTry = stageOfR(r) === 'try';
        cook(r, n);
        if (wasTry) askHowWasIt(r.id);
      });
      break;
    }
    case 'delete-recipe': deleteRecipeUndoable(id); break;
    case 'recipe-menu': openRecipeMenu(id); break;
    case 'stage-menu': openStageMenu(id); break;
    case 'toggle-fav': { const r = get('recipes', id); if (r) setStage(id, stageOfR(r) === 'fav' ? 'tried' : 'fav'); break; }
    case 'q-retry': { const q = get('queue', id); upsert('queue', { ...q, status: 'pending', error: '' }, { silent: true }); changed(); break; }
    case 'q-remove': remove('queue', id); changed(); break;
    case 'q-manual': {
      const q = get('queue', id);
      ui.prefillUrl = q.url || '';
      ui.prefillSource = q.type === 'photo' ? { source: { type: q.kind, book: q.book || '', page: q.page || '' }, sourcePhotos: q.scans || [] } : null;
      ui.newFolder = q.folderId || null;
      ui.edit = null;
      remove('queue', id);
      location.hash = '#/edit/new';
      break;
    }
    case 'sl-open': openItemEdit(id); break;
    case 'sl-select': if (e.target.tagName !== 'INPUT' && ui.sel) { if (ui.sel.has(id)) ui.sel.delete(id); else ui.sel.add(id); render(); } break;
    case 'sl-select-group': {
      const g = listGroups(live('shopping').filter((i) => !i.checked)).find(([k]) => k === btn.dataset.value);
      if (g) { const all = g[2].every((i) => ui.sel.has(i.id)); for (const i of g[2]) { if (all) ui.sel.delete(i.id); else ui.sel.add(i.id); } }
      render();
      break;
    }
    case 'sl-cart-toggle': ui.cartOpen = !ui.cartOpen; render(); break;
    case 'sl-cart-main': startPutAway(); break;
    case 'list-menu': openListMenu(); break;
    case 'sl-view': setListMode(btn.dataset.value); ui.reorder = false; ui.lvOpen = false; changed(); render(); break;
    case 'sl-filter': {
      const f = listFilters();
      if (btn.dataset.kind === 'shop') f.shop = f.shop === btn.dataset.value ? '' : btn.dataset.value;
      if (btn.dataset.kind === 'low') f.low = !f.low;
      render();
      break;
    }
    case 'list-f-x': { const f = listFilters(); if (btn.dataset.kind === 'shop') f.shop = ''; else f.low = false; render(); break; }
    case 'list-f-clear': ui.listFilters = null; render(); break;
    case 'reorder-done': ui.reorder = false; render(); break;
    case 'sel-start': ui.sel = new Set(); render(); break;
    case 'sel-done': ui.sel = null; render(); break;
    case 'sel-all': {
      const open = live('shopping').filter((i) => !i.checked);
      ui.sel = open.every((i) => ui.sel.has(i.id)) ? new Set() : new Set(open.map((i) => i.id));
      render();
      break;
    }
    case 'sel-group': {
      const g = listGroups(live('shopping').filter((i) => !i.checked)).find(([k]) => k === btn.dataset.value);
      if (g) { const all = g[2].every((i) => ui.sel.has(i.id)); for (const i of g[2]) { if (all) ui.sel.delete(i.id); else ui.sel.add(i.id); } }
      render();
      break;
    }
    case 'sel-shops': openShopsForMany(); break;
    case 'sel-delete': {
      const items = selectedItems();
      if (!items.length) break;
      const snaps = items.map((i) => ({ ...i }));
      for (const i of items) remove('shopping', i.id);
      ui.sel = null;
      changed();
      toast(t('itemsDeleted', snaps.length), { undo: () => { for (const x of snaps) upsert('shopping', x); changed(); } });
      break;
    }
    case 'shop-new': openShopEdit(null); break;
    case 'shop-edit': openShopEdit(id); break;
    case 'clear-checked': clearChecked(); break;
    case 'share-list': shareList(); break;
    case 'p-inc':
    case 'p-dec': {
      const p = get('pantry', id);
      const pack = p.packQty ? convert(p.packQty, p.packUnit || '', p.unit || '') : null;
      const step = pack && pack > 0 ? pack : stepFor(p.unit);
      const qty = Math.max(0, round((num(p.qty) || 0) + (action === 'p-inc' ? step : -step)));
      upsert('pantry', { ...p, qty }, { silent: true });
      ensureLowItems();
      changed();
      break;
    }
    case 'p-edit': openPantryEdit(get('pantry', id)); break;
    case 'folder-new': openFolderEdit(null, currentFolderId()); break;
    case 'photo-import': openPhotoCapture(); break;
    case 'book-import': openBookImport(); break;
    case 'photo-search': openPhotoSearch(); break;
    case 'online-toggle': { const o = onlineState(); const v = btn.dataset.value; o.selected = o.selected.includes(v) ? o.selected.filter((x) => x !== v) : [...o.selected, v]; render(); break; }
    case 'online-clear': onlineState().selected = []; render(); break;
    case 'online-search': runOnlineSearch(); break;
    case 'online-hidden': { const o = onlineState(); o.showHidden = !o.showHidden; render(); break; }
    case 'online-import': saveOnlineRecipe(btn.dataset.value); break;
    case 'key-edit': ui.keyEdit = btn.dataset.value; ui.keyMsg = null; render(); break;
    case 'key-cancel': ui.keyEdit = ''; ui.keyMsg = null; render(); break;
    case 'key-remove': { const svc = btn.dataset.value; askConfirm({ text: t('keyRemoveConfirm', SRC_LABEL[svc]), ok: t('delete'), danger: true }).then((ok) => { if (ok) { setPref(PHOTO_KEYS[svc], ''); ui.keyMsg = null; changed(); } }); break; }
    case 'key-test': { const svc = btn.dataset.value; testKey(svc, photoKey(svc)).then((r) => { ui.keyMsg = { svc, r }; render(); }); break; }
    case 'book-fix': openBookFix(id); break;
    case 'open-book': ui.search = ''; ui.filters = null; ui.showFilters = false; location.hash = folderHref(id); break;
    case 'put-away': startPutAway(); break;
    case 'pa-scan': putAwayScan(); break;
    case 'dept-jump': document.getElementById(`dept-${btn.dataset.value}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }); break;
    case 'seg': if (!btn.dataset.keep) ui.search = ''; saveSettings({ recipeSeg: btn.dataset.value }).then(() => { if (route().name !== 'recipes') location.hash = '#/recipes'; else render(); }); break;
    case 'pantry-toggle': ui.withPantry = !ui.withPantry; if (route().name !== 'recipes' && route().name !== 'folder') location.hash = '#/recipes'; else render(); break;
    case 'open-add': openSheet('add'); break;
    case 'recipes-q-clear': ui.search = ''; render(); break;
    case 'es-staple': {
      const set = ui.pantryStart || (ui.pantryStart = new Set());
      if (set.has(id)) set.delete(id); else set.add(id);
      render();
      break;
    }
    case 'es-staples-add': addStartStaples(); break;
    case 'trip-only': ui.tripOnly = !ui.tripOnly; render(); break;
    case 'receipt-putaway': startReceiptPutAway(id); break;
    case 'receipt-remove': undoableRemove('queue', id, () => render()); break;
    case 'es-type': openQuickAdd('pantry'); break;
    case 'open-filters': case 'filters-toggle': ui.filtersOpen = !filtersOpen(); ui.sortOpen = false; if (!ui.filtersOpen) ui.pinEdit = false; render(); break;
    case 'sort-open': ui.sortOpen = !ui.sortOpen; render(); break;
    case 'sort-pick': { const v = btn.dataset.value; setSort(v, v === sortBase() && sortReversed()).then(() => { ui.sortOpen = false; render(); }); break; }
    case 'sort-rev': setSort(sortBase(), !sortReversed()).then(render); break;
    case 'f-sec': ui.fSec = ui.fSec === btn.dataset.value ? null : btn.dataset.value; ui.sortOpen = false; render(); break;
    case 'sheet-close': if (modal.open) modal.close(); else if (ui.ctxAdd) { ui.ctxAdd = false; render(); } break;
    // v48: the Filtri panels of Spesa and Dispensa, their view pickers, the quick-add sheets and the add tabs
    case 'lp-toggle': ui.listPanel = !ui.listPanel; ui.lvOpen = false; render(); break;
    case 'pp-toggle': ui.pantryPanel = !ui.pantryPanel; ui.pvOpen = false; render(); break;
    case 'lv-open': ui.lvOpen = !ui.lvOpen; render(); break;
    case 'pv-open': ui.pvOpen = !ui.pvOpen; render(); break;
    case 'qa-open': openQuickAdd(btn.dataset.value); break;
    case 'qa-mode': ui.qaMode = btn.dataset.value; ui.qaRebuild = true; render(); break;
    case 'qa-place': { // just the chips: the field keeps what's typed and its focus
      ui.qaPlace = btn.dataset.value;
      for (const b of btn.closest('.qa-place').querySelectorAll('[data-action=qa-place]')) { const on = b.dataset.value === ui.qaPlace; b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); }
      break;
    }
    case 'qa-scan': if (modal.open) modal.close(); startScan(); break;
    case 'qa-item': {
      if (btn.dataset.kind === 'list') { const it = get('shopping', btn.dataset.id); if (it) openItemEdit(it.id); }
      else { const p = get('pantry', btn.dataset.id); if (p) openPantryEdit(p); }
      break;
    }
    case 'add-tab': ui.addTab = btn.dataset.value; if (modal.open) refreshSheet(); else render(); break;
    case 'sort': saveSettings({ sort: btn.dataset.value, sortRev: false }).then(render); break;
    case 'rview': saveSettings({ recipeView: btn.dataset.value }).then(render); break;
    case 'f-archived': { const f = filters(); f.archived = !f.archived; render(); break; }
    case 'f-x': {
      const f = filters();
      const k = btn.dataset.kind;
      if (k === 'pantry') ui.withPantry = false;
      else if (k === 'tag') f.tags = f.tags.filter((x) => x !== btn.dataset.value);
      else if (k === 'archived') f.archived = false;
      else if (k === 'source' || k === 'ready') f[k] = '';
      else f[k] = 0;
      render();
      break;
    }
    case 'set-stage': setStage(id, btn.dataset.value); break;
    case 'f-tag': { const f = filters(); const v = btn.dataset.value; f.tags = f.tags.includes(v) ? f.tags.filter((x) => x !== v) : [...f.tags, v]; render(); break; }
    case 'f-source': { const f = filters(); f.source = f.source === btn.dataset.value ? '' : btn.dataset.value; render(); break; }
    case 'f-time': { const f = filters(); const v = +btn.dataset.value; f.maxTime = f.maxTime === v ? 0 : v; render(); break; }
    case 'f-active': { const f = filters(); const v = +btn.dataset.value; f.maxActive = f.maxActive === v ? 0 : v; render(); break; }
    case 'f-kcal': { const f = filters(); const v = +btn.dataset.value; f.maxKcal = f.maxKcal === v ? 0 : v; render(); break; }
    case 'f-prot': { const f = filters(); const v = +btn.dataset.value; f.minProt = f.minProt === v ? 0 : v; render(); break; }
    case 'srv-reset': delete ui.servings[id]; render(); break;
    case 'f-ready': { const f = filters(); f.ready = f.ready === btn.dataset.value ? '' : btn.dataset.value; render(); break; }
    case 'f-clear': ui.filters = null; render(); break;
    case 'tag-remove': {
      const r = get('recipes', id);
      const v = btn.dataset.value;
      if (v.startsWith('auto:')) upsert('recipes', { ...r, hiddenTags: [...new Set([...(r.hiddenTags || []), v.slice(5)])] }, { silent: true });
      else upsert('recipes', { ...r, tags: (r.tags || []).filter((x) => x !== v) }, { silent: true });
      changed();
      break;
    }
    case 'add-missing': addMissingToList(id); break;
    case 'notify-on': enableNotifications(); break;
    case 'notify-off': disableNotifications(); break;
    case 'notify-test': {
      const items = expiringItems();
      showLocal(t('notifyTitle'), items.length ? reminderBody(items) : t('notifyTestBody')).catch(() => {});
      break;
    }
    case 'folder-edit': e.preventDefault(); openFolderEdit(get('folders', id)); break;
    case 'pin-edit': ui.pinEdit = !ui.pinEdit; render(); break;
    case 'pin-toggle': togglePin(btn.dataset.value); break;
    case 'tags-more': ui.allTags = !ui.allTags; render(); break;
    case 'list-mode': setListMode(btn.dataset.value); changed(); render(); break;
    case 'pantry-q-clear': {
      ui.pantryQ = '';
      const f = document.getElementById('pantry-q');
      if (f) f.value = '';
      render();
      document.getElementById('pantry-q')?.focus({ preventScroll: true });
      break;
    }
    case 'p-filter': { const fs = pantryFilters(); const v = btn.dataset.value; ui.pantryFilters = fs.includes(v) ? fs.filter((x) => x !== v) : [...fs, v]; render(); break; }
    case 'p-filter-clear': ui.pantryFilters = []; render(); break;
    case 'p-place': pRankHold.clear(); saveSettings({ pantryPlace: btn.dataset.value }).then(render); break;
    case 'places-edit': openPlacesEditor(); break;
    case 'pl-up': movePlace(id, -1); openPlacesEditor(); break;
    case 'pl-down': movePlace(id, 1); openPlacesEditor(); break;
    case 'pl-more': openPlacePage(id); break;
    case 'pl-reset': { const n = { ...(placesPref().names || {}) }; delete n[id]; savePlaces({ names: n }); openPlacePage(id); break; }
    case 'pl-add-dept': openPlaceAddDept(id); break;
    case 'pl-take': setDeptPlace(btn.dataset.value, id); openPlacePage(id); break;
    case 'dept-open': openDeptSheet(btn.dataset.value, btn.dataset.back || ''); break;
    case 'dept-place': setDeptPlace(btn.dataset.value, btn.dataset.place); openDeptSheet(btn.dataset.value, btn.dataset.back || ''); break;
    case 'p-mode': pRankHold.clear(); ui.pvOpen = false; saveSettings({ pantryMode: btn.dataset.value }).then(render); break;
    case 'p-level': setLevel(get('pantry', id), btn.dataset.value); break;
    case 'pantry-menu': openPantryMenu(); break;
    case 'staples-pick': openStaplesPicker(btn.dataset.value === 'suggest'); break;
    case 'staples-no': setPref('staplesAsked', Date.now()); changed(); render(); break;
    case 'low-add-all': {
      const ps = kitchen.pendingLow();
      for (const p of ps) kitchen.addLowItem(p, lowBuy(p));
      ensureLowItems({ quiet: true }); changed();
      toast(ps.length === 1 ? t('lowAddedOne', ps[0].name, (() => { const it = get('shopping', `low_${ps[0].id}`); return it && it.qty != null ? qtyText(it.qty, it.unit) : ''; })()) : t('lowAddedN', ps.length), {
        undo: () => { for (const p of ps) { const cur = get('shopping', `low_${p.id}`); if (cur && !cur.checked) remove('shopping', cur.id); } changed(); },
      });
      break;
    }
    case 'low-skip-all': for (const p of kitchen.pendingLow()) kitchen.skipLow(p); changed(); break;
    case 'low-unskip': { const p = get('pantry', id); if (p) { kitchen.addLowItem(p, lowBuy(p)); changed(); toast(t('lowAddedOne', p.name, '')); } break; }
    case 'fu-link': openFoodLink(btn.dataset.value); break;
    case 'fu-new': openNewFood(btn.dataset.value); break;
    case 'fu-del': undoableRemove('foods', id, () => { refreshUserFoods(); render(); }); break;
    case 'fu-alt-x': {
      const f = get('foods', id);
      if (f) { const alt = (f.alt || []).filter((_, i) => i !== Number(btn.dataset.i)); if (alt.length || f.id.startsWith('u_')) upsert('foods', { ...f, alt }, { silent: true }); else remove('foods', f.id); refreshUserFoods(); changed(); render(); }
      break;
    }
    case 'shop-q-clear': {
      ui.listQ = '';
      const f = document.getElementById('shop-q');
      if (f) f.value = ''; // the redraw keeps what's typed in the focused field
      render();
      document.getElementById('shop-q')?.focus({ preventScroll: true });
      break;
    }
    case 'sel-row': { if (ui.sel.has(id)) ui.sel.delete(id); else ui.sel.add(id); render(); break; }
    case 'dept-reset': setPref('deptOrder', []); changed(); render(); break;
    case 'suggest-sort': saveSettings({ suggestSort: btn.dataset.value }).then(render); break;
    case 'folder-delete': openFolderDelete(get('folders', id)); break;
    case 'new-recipe':
      ui.newFolder = targetFolderId();
      ui.prefillSource = null;
      ui.prefillUrl = '';
      ui.edit = null;
      location.hash = '#/edit/new';
      break;
    case 'photo-remove':
      ui.edit.photos.splice(+btn.dataset.i, 1);
      refreshPhotoStrip();
      break;
    case 'photo-cover': {
      const [p] = ui.edit.photos.splice(+btn.dataset.i, 1);
      ui.edit.photos.unshift(p);
      refreshPhotoStrip();
      break;
    }
    case 'view-photo': {
      const img = btn.querySelector('img');
      if (img?.src) openModal(`<img class="full" src="${esc(img.src)}" alt=""><div class="button-row"><button class="btn" value="cancel">${esc(t('back'))}</button></div>`, () => {});
      break;
    }
    case 'tagdef-edit': openTagDefEdit(btn.dataset.value); break;
    case 'tagdef-new': openTagDefEdit(null); break;
    case 'owntag-rename': openOwnTagRename(btn.dataset.value); break;
    case 'owntag-delete': {
      const name = btn.dataset.value;
      askConfirm({ text: t('confirmDeleteTag', name), ok: t('delete'), danger: true }).then((ok) => {
        if (!ok) return;
        unpin(name);
        for (const r of live('recipes').filter((x) => (x.tags || []).includes(name))) upsert('recipes', { ...r, tags: r.tags.filter((x) => x !== name) }, { silent: true });
        changed();
      });
      break;
    }
    case 'srv-edit': ui.srvEdit = true; ui.srvMsg = null; render(); break;
    case 'srv-cancel': ui.srvEdit = false; ui.srvMsg = null; ui.srvDraft = null; render(); break;
    case 'srv-off':
      askConfirm({ text: t('srvOffQ'), ok: t('srvOff'), danger: true }).then((ok) => { if (ok) stopServer(); });
      break;
    case 'gh-edit': ui.ghEdit = true; ui.connMsg = ''; render(); break;
    case 'gh-cancel': ui.ghEdit = false; ui.connMsg = ''; render(); break;
    case 'gh-disconnect':
      askConfirm({ text: t('confirmDisconnect'), ok: t('disconnect'), danger: true }).then((ok) => {
        if (ok) saveSettings({ token: '', verified: false }).then(() => { ui.ghEdit = false; ui.connMsg = ''; render(); updateSyncBadge(); });
      });
      break;
    case 'wipe-local':
      askConfirm({ text: t('wipeLocalConfirm'), ok: t('wipeLocal'), danger: true }).then((ok) => {
        if (ok) wipeLocalData().then(() => { toast(t('wipedLocal')); changed(); }); // changed() also schedules a sync
      });
      break;
    case 'sync-now': runSync().then(() => { ui.connMsg = state.meta.lastError ? `err_${state.meta.lastError}` : ''; render(); }); break;
    case 'export': exportData(); break;
    default: break;
  }
}
view.addEventListener('click', onViewClick);
// the calories line on a recipe stays open across redraws (e.g. changing the people)
view.addEventListener('toggle', (e) => {
  if (e.target.matches?.('.nutri-line')) ui.nutriOpen = e.target.open;
  if (e.target.matches?.('.tag-group')) (ui.tagOpen ||= {})[e.target.dataset.group] = e.target.open;
}, true);

// ---------- notifications ----------

const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isStandalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;

function thisDevice() { return state.settings.deviceId ? get('devices', state.settings.deviceId) : null; }
function pushOn() { const d = thisDevice(); return Boolean(d && d.enabled && d.subscription); }

function notifySection() {
  let body;
  if (!pushSupported()) {
    body = `<p class="hint">${esc(t(isIOS() && !isStandalone() ? 'notifyIOS' : 'notifyUnsupported'))}</p>`;
  } else if (!isConfigured()) {
    body = `<p class="hint">${esc(t('notifyNeedsGithub'))}</p>`;
  } else if (pushOn() && Notification.permission === 'granted') {
    body = `<p class="conn good">${esc(t('notifyOn'))}</p>
      <div class="button-row">
        <button class="btn" data-action="notify-test">${esc(t('notifyTest'))}</button>
        <button class="btn ghost" data-action="notify-off">${esc(t('notifyDisable'))}</button>
      </div>`;
  } else if (Notification.permission === 'denied') {
    body = `<p class="conn bad">${esc(t('notifyDenied'))}</p>`;
  } else {
    body = `<p class="hint">${esc(t('notifyExplain'))}</p>
      <button class="btn primary" data-action="notify-on">🔔 ${esc(t('notifyEnable'))}</button>`;
  }
  return `<div id="notify">${ui.notifyMsg ? `<p class="conn bad">${esc(ui.notifyMsg)}</p>` : ''}${body}</div>`;
}

function urlBase64ToUint8Array(b64) {
  const pad = '='.repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

function deviceName() {
  const ua = navigator.userAgent;
  if (/iphone/i.test(ua)) return 'iPhone';
  if (/ipad/i.test(ua) || isIOS()) return 'iPad';
  if (/android/i.test(ua)) return 'Android';
  if (/mac/i.test(ua)) return 'Mac';
  if (/windows/i.test(ua)) return 'Windows';
  return 'Linux';
}

async function saveDevice(patch) {
  let id = state.settings.deviceId;
  if (!id) { id = uid(); await saveSettings({ deviceId: id }); }
  const prev = get('devices', id) || { id, name: deviceName() };
  upsert('devices', {
    ...prev, ...patch,
    lang: getLang(),
    tz: Intl.DateTimeFormat().resolvedOptions().timeZone,
    remindDays: remindDefault(),
  }, { silent: true });
  changed();
}

async function enableNotifications() {
  ui.notifyMsg = '';
  try {
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') { render(); return; }
    const key = await getOrCreateVapidPublicKey();
    const reg = await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    const keyBytes = urlBase64ToUint8Array(key);
    // A subscription made with different keys (e.g. from an old setup) must be replaced.
    if (sub && sub.options?.applicationServerKey) {
      const cur = new Uint8Array(sub.options.applicationServerKey);
      if (cur.length !== keyBytes.length || cur.some((b, i) => b !== keyBytes[i])) { await sub.unsubscribe(); sub = null; }
    }
    if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes });
    await saveDevice({ enabled: true, subscription: sub.toJSON() });
    toast(t('notifyOn'));
  } catch (e) {
    ui.notifyMsg = `${t('notifyFailed')} (${e.code || e.name || e.message})`;
    render();
  }
}

async function disableNotifications() {
  try {
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();
    if (sub) await sub.unsubscribe();
  } catch { /* ignore */ }
  await saveDevice({ enabled: false, subscription: null });
}

function reminderBody(items) {
  const lines = items.slice(0, 4).map((x) => `${x.p.name}: ${expiryText(x.d)}`);
  if (items.length > 4) lines.push(t('andMore', items.length - 4));
  return lines.join('\n');
}

async function showLocal(title, body) {
  const reg = await navigator.serviceWorker?.ready;
  const opts = { body, icon: 'icons/ricette-192.png', badge: 'icons/ricette-192.png', tag: 'expiry', data: { url: './#/pantry' } };
  if (reg?.showNotification) return reg.showNotification(title, opts);
  return new Notification(title, opts);
}

// When this device doesn't get push reminders (e.g. no GitHub or no push
// support), remind once a day while the app is open.
async function localReminder() {
  const items = expiringItems();
  if (!items.length || pushOn()) return;
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  const today = todayStr();
  if (state.settings.lastLocalReminder === today) return;
  await saveSettings({ lastLocalReminder: today });
  try { await showLocal(t('notifyTitle'), reminderBody(items)); } catch { /* ignore */ }
}

// ---------- recipe from a photo (cookbook page or note) ----------

function booksDatalist() {
  const books = [...new Set(live('recipes').map((r) => r.source?.book).filter(Boolean))].sort();
  return `<datalist id="books">${books.map((b) => `<option value="${esc(b)}">`).join('')}</datalist>`;
}

function captureStrip(c) {
  return `${c.scans.map((p, i) => `<div class="shot page">${photoTag(p)}
      <span class="badge cover">${i + 1}</span>
      <button type="button" class="mini x" data-action="scan-remove" data-i="${i}" aria-label="${esc(t('remove'))}">×</button></div>`).join('')}
    <label class="shot add page">
      <input type="file" accept="image/*" multiple id="scan-input" hidden>
      <span>＋<br>${esc(t(c.scans.length ? 'addPage' : 'takePhoto'))}</span>
    </label>
    ${c.busy ? '<div class="shot page busy"><span class="spinner"></span></div>' : ''}`;
}

function refreshCapture() {
  const c = ui.capture;
  const strip = modal.querySelector('#scan-strip');
  if (!c || !strip) return;
  strip.innerHTML = captureStrip(c);
  hydrate(strip);
  const pasted = modal.querySelector('textarea[name=pasted]')?.value.trim();
  modal.querySelector('button[value=ok]').disabled = (!c.scans.length && !pasted) || c.busy;
}

// Text copied from the photo (iPhone Live Text, Google Lens) → read here on the device → edit form to check.
function openParsedText(text, kind, form, c) {
  const r = parseRecipeText(text);
  ui.prefillUrl = '';
  ui.newFolder = targetFolderId();
  ui.prefillSource = {
    title: r.title, servings: r.servings, time: r.time, notes: r.notes, steps: r.steps,
    ingredients: parseIngs(r.ingredients),
    source: { type: kind, book: kind === 'book' ? (form.book?.value ?? c.book ?? '').trim() : '', page: kind === 'book' ? (form.page?.value ?? c.page ?? '').trim() : '' },
    sourcePhotos: [...(c.scans || [...(c.roles?.ingredients || []), ...(c.roles?.steps || [])])],
    findImageFor: r.title, lang: r.lang,
  };
  ui.edit = null;
  ui.capture = null;
  location.hash = '#/edit/new';
  if (route().name === 'edit') render();
}

// Look up a photo of the dish on Wikipedia and offer it as the cover.
async function lookForDishPhoto(edit, title, lang) {
  if (!title || !navigator.onLine) return;
  let found;
  try { found = await findDishImage(title, lang || getLang()); } catch { return; }
  if (!found || ui.edit !== edit || edit.photos.length) return;
  try {
    const res = await fetch(found.url);
    if (!res.ok) throw new Error('img');
    const path = await addPhoto(edit.id, await res.blob());
    if (ui.edit !== edit || edit.photos.length) return;
    edit.photos.push(path);
    edit.imageCredit = { ...found.credit, photo: path };
    refreshPhotoStrip();
    toast(t('photoFromWiki'));
  } catch {
    // the picture can't be downloaded from here: link it instead
    const inp = document.querySelector('#edit-form input[name=image]');
    if (ui.edit === edit && inp && !inp.value) {
      inp.value = found.url;
      edit.imageCredit = { ...found.credit, photo: found.url };
      toast(t('photoFromWiki'));
    }
  }
}

// v50: a recipe from photos, step by step: the ingredients, then the method, then (optionally) the dish.
// The queue item keeps `scans` = the pages to read (older importers read just those) and `roles` for the new one.
const CAP_STEPS = ['ingredients', 'steps', 'dish', 'review'];
function openPhotoCapture() {
  const c = ui.capture = { id: uid(), kind: 'book', step: 'ingredients', same: false, roles: { ingredients: [], steps: [], dish: [] }, busy: false, book: '', page: '', pasted: '' };
  const order = () => (c.same ? ['ingredients', 'dish', 'review'] : CAP_STEPS);
  const textScans = () => (c.same ? [...c.roles.ingredients] : [...c.roles.ingredients, ...c.roles.steps]);
  const stepTitle = (k) => t(k === 'ingredients' && c.same ? 'capStep_both' : `capStep_${k}`);
  openModal(`
    <h2>${esc(t('fromPhoto'))}</h2>
    <div class="seg" role="radiogroup">
      <label><input type="radio" name="kind" value="book" checked> 📖 ${esc(t('srcBook'))}</label>
      <label><input type="radio" name="kind" value="note"> ✍️ ${esc(t('srcNote'))}</label>
    </div>
    <div class="cap-steps" id="cap-steps"></div>
    <div class="cap-body" id="cap-body"></div>
    <p class="hint small">${esc(t(isConfigured() ? 'captureFree' : 'importNeedsGithub'))}</p>
    <div class="button-row cap-foot" id="cap-foot"></div>`, (form) => {
    const kind = form.kind.value;
    if (c.step === 'ingredients' && c.pasted.trim()) { openParsedText(c.pasted.trim(), kind, form, c); return; }
    if (!textScans().length) return;
    upsert('queue', {
      id: c.id, type: 'photo', kind, scans: textScans(),
      roles: { ingredients: [...c.roles.ingredients], steps: c.same ? [] : [...c.roles.steps], dish: [...c.roles.dish], same: c.same },
      status: 'pending', addedAt: Date.now(), folderId: targetFolderId(),
      book: kind === 'book' ? (form.book?.value ?? c.book).trim() : '', page: kind === 'book' ? (form.page?.value ?? c.page).trim() : '',
    }, { silent: true });
    ui.capture = null;
    changed();
  });
  const formEl = modal.querySelector('form');
  formEl.classList.add('capture', 'is-book', 'guided');
  const draw = () => {
    const steps = order().filter((k) => k !== 'review');
    const at = order().indexOf(c.step);
    modal.querySelector('#cap-steps').innerHTML = CAP_STEPS.filter((k) => k !== 'review').map((k, i) => {
      const skipped = c.same && k === 'steps';
      const idx = order().indexOf(k);
      const cls = skipped ? 'skip' : k === c.step ? 'on' : idx >= 0 && idx < at ? 'done' : '';
      return `<button type="button" class="cap-step ${cls}" data-action="cap-go" data-value="${k}" ${skipped || idx > at ? 'disabled' : ''}><span class="bar"></span><span>${i + 1}. ${esc(skipped ? t('capStepSame') : stepTitle(k))}</span></button>`;
    }).join('');
    const body = modal.querySelector('#cap-body');
    if (c.step === 'review') {
      body.innerHTML = `<h3 class="cap-h">${esc(t('capReview'))}</h3>
        <ul class="cap-review">${steps.map((k) => { const list = c.roles[k]; return `<li>
          <span class="cap-thumbs">${list.slice(0, 3).map((ph) => `<span class="shot page mini">${photoTag(ph)}</span>`).join('')}</span>
          <span class="cap-what"><strong>${esc(stepTitle(k))}</strong><small>${esc(list.length ? t('capPhotos', list.length) : t(k === 'dish' ? 'capDishNone' : 'capNone'))}</small></span>
          <button type="button" class="link-btn" data-action="cap-go" data-value="${k}">${esc(t('capRedo'))}</button></li>`; }).join('')}</ul>
        <div class="two book-only">
          <label>${esc(t('bookTitle'))}<input name="book" list="books" autocomplete="off" placeholder="${esc(t('optional'))}" value="${esc(c.book)}"></label>
          <label>${esc(t('page'))}<input name="page" inputmode="numeric" autocomplete="off" placeholder="${esc(t('optional'))}" value="${esc(c.page)}"></label>
        </div>
        ${booksDatalist()}
        <p class="hint small">${esc(t('capReviewHint'))}</p>`;
      hydrate(body);
    } else {
      const list = c.roles[c.step];
      body.innerHTML = `<h3 class="cap-h">${esc(stepTitle(c.step))}</h3>
        <p class="hint">${esc(t(c.step === 'ingredients' && c.same ? 'capHint_both' : `capHint_${c.step}`))}</p>
        <div class="photo-strip" id="scan-strip">${captureStrip({ scans: list, busy: c.busy })}</div>
        ${c.step === 'ingredients' ? `<label class="check cap-same"><input type="checkbox" name="same" ${c.same ? 'checked' : ''}> ${esc(t('capSamePage'))}</label>
        <details class="paste" ${c.pasted ? 'open' : ''}>
          <summary>${esc(t('pasteText'))}</summary>
          <p class="hint small">${esc(t('pasteHint'))}</p>
          <textarea name="pasted" rows="7" placeholder="${esc(t('pasteTextPh'))}">${esc(c.pasted)}</textarea>
        </details>` : ''}`;
      hydrate(body);
    }
    const foot = modal.querySelector('#cap-foot');
    const n = c.step === 'review' ? 0 : c.roles[c.step].length;
    const first = c.step === 'ingredients';
    foot.innerHTML = `${c.step === 'review'
      ? `<button class="btn primary" value="ok" ${textScans().length && !c.busy ? '' : 'disabled'}>${esc(t('capImport'))}</button>`
      : first && c.pasted.trim() ? `<button class="btn primary" value="ok">${esc(t('capUseText'))}</button>`
        : `<button type="button" class="btn ${n || c.step === 'dish' ? 'primary' : ''}" data-action="cap-next" ${n || c.step === 'dish' ? '' : 'disabled'}>${esc(t(n || c.step !== 'dish' ? 'capNext' : 'capSkip'))}</button>`}
      ${first ? '' : `<button type="button" class="btn" data-action="cap-back">${esc(t('capBack'))}</button>`}
      <button class="btn ghost" value="cancel" formnovalidate>${esc(t('cancel'))}</button>`;
  };
  const keepFields = () => {
    const bk = modal.querySelector('input[name=book]'); if (bk) c.book = bk.value;
    const pg = modal.querySelector('input[name=page]'); if (pg) c.page = pg.value;
  };
  const go = (k) => { keepFields(); c.step = k; draw(); };
  draw();
  modal.onchange = async (e) => {
    const el = e.target;
    if (el.name === 'kind') { c.kind = el.value; formEl.classList.toggle('is-book', el.value === 'book'); }
    if (el.name === 'same') { c.same = el.checked; draw(); }
    if (el.id === 'scan-input' && el.files.length) {
      const role = c.step;
      c.busy = true; draw();
      for (const f of [...el.files]) {
        try { c.roles[role].push(await addScan(c.id, f)); } catch { toast(t('photoError')); }
      }
      c.busy = false; draw();
    }
  };
  modal.oninput = (e) => {
    if (e.target.name !== 'pasted') return;
    const had = Boolean(c.pasted.trim());
    c.pasted = e.target.value;
    if (had !== Boolean(c.pasted.trim())) { // only the buttons change; the text box keeps its focus
      const ta = e.target; const pos = ta.selectionStart;
      draw();
      const again = modal.querySelector('textarea[name=pasted]'); again.focus(); again.setSelectionRange(pos, pos);
    }
  };
  modal.onclick = (e) => {
    const b = e.target.closest('[data-action]');
    if (!b) return;
    const act = b.dataset.action;
    if (act === 'scan-remove' && c.step !== 'review') { c.roles[c.step].splice(+b.dataset.i, 1); draw(); }
    if (act === 'cap-next') go(order()[order().indexOf(c.step) + 1]);
    if (act === 'cap-back') go(order()[Math.max(0, order().indexOf(c.step) - 1)]);
    if (act === 'cap-go') go(b.dataset.value);
  };
}

// ---------- shop receipts (v44): photo → read by the GitHub job → the Metti in dispensa screen ----------

function openReceiptCapture() {
  if (!isConfigured()) { toast(t('receiptNeedsGithub')); return; }
  const c = ui.capture = { id: uid(), kind: 'receipt', scans: [], busy: false };
  openModal(`
    <h2>🧾 ${esc(t('receiptRead'))}</h2>
    <div class="photo-strip" id="scan-strip"></div>
    <p class="hint">${esc(t('receiptHint'))}</p>
    <p class="hint small">${esc(t('receiptPrivacy'))}</p>
    <div class="button-row">
      <button class="btn primary" value="ok" disabled>${esc(t('receiptSend'))}</button>
      <button class="btn" value="cancel" formnovalidate>${esc(t('cancel'))}</button>
    </div>`, () => {
    if (!c.scans.length) return;
    upsert('queue', { id: c.id, type: 'receipt', scans: [...c.scans], status: 'pending', addedAt: Date.now() }, { silent: true });
    ui.capture = null;
    changed();
    toast(t('receiptSent'));
  }, { sheet: true });
  refreshCapture();
  modal.onchange = async (e) => {
    const el = e.target;
    if (el.id === 'scan-input' && el.files.length) {
      c.busy = true; refreshCapture();
      for (const f of [...el.files]) {
        try { c.scans.push(await addScan(c.id, f)); } catch { toast(t('photoError')); }
      }
      c.busy = false; refreshCapture();
    }
  };
  modal.onclick = (e) => {
    const b = e.target.closest('[data-action=scan-remove]');
    if (!b) return;
    c.scans.splice(+b.dataset.i, 1);
    refreshCapture();
  };
}

function receiptCards() {
  const list = live('queue').filter((q) => q.type === 'receipt').sort((a, b) => (b.addedAt || 0) - (a.addedAt || 0));
  return list.map((q) => {
    const x = `<button type="button" class="icon-btn" data-action="receipt-remove" data-id="${esc(q.id)}" aria-label="${esc(t('remove'))}">✕</button>`;
    if (q.status === 'done') {
      return `<div class="card receipt-card done"><span class="rc-ico" aria-hidden="true">🧾</span><div class="rc-main"><strong>${esc(t('receiptDone', (q.items || []).length))}</strong>${q.total != null ? `<small>${esc(t('receiptTotal', q.total.toFixed(2).replace('.', getLang() === 'en' ? '.' : ',')))}</small>` : ''}</div>
        <button type="button" class="btn primary small" data-action="receipt-putaway" data-id="${esc(q.id)}">📦 ${esc(t('putAway'))}</button>${x}</div>`;
    }
    if (q.status === 'error') {
      return `<div class="card receipt-card error"><span class="rc-ico" aria-hidden="true">🧾</span><div class="rc-main"><strong>${esc(t('receiptFailed'))}</strong><small>${esc(t(q.error === 'no_items' ? 'receiptNoItems' : 'receiptTryAgain'))}</small></div>${x}</div>`;
    }
    const msg = navigator.onLine && !state.meta.dirty ? t('receiptReading') : t('importQueuedOffline');
    return `<div class="card receipt-card pending"><span class="spinner"></span><div class="rc-main"><strong>${esc(msg)}</strong><small>${esc(t('receiptWait'))}</small></div>${x}</div>`;
  }).join('');
}

function startReceiptPutAway(id) {
  const q = get('queue', id);
  if (!q || !(q.items || []).length) return;
  const open = live('shopping');
  const used = new Set();
  const rows = q.items.map((it) => {
    const name = String(it.name || '').trim();
    // bought what was on the list: putting it away takes it off the list too
    const onList = open.find((i) => !used.has(i.id) && sameFood(i, name));
    if (onList) used.add(onList.id);
    return { itemId: onList?.id || null, include: true, name, qty: it.qty ?? 1, unit: it.unit || '', expires: '', pantryId: null, raw: it.raw || '', ...foodFields(name) };
  });
  ui.putaway = { rows, flash: -1, receiptId: id };
  location.hash = '#/putaway';
}

// ---------- barcode scanning ----------

const tt = (k, ...a) => esc(t(k, ...a));

function packText(p) {
  return p.packQty ? qtyText(p.packQty, p.packUnit) : '';
}

async function startScan() {
  const code = await scanBarcode($('#scanner'), tt);
  if (!code) return;
  const known = pantryByCode(code);
  if (known) openScanKnown(known);
  else openScanNew(code);
}

function earlier(a, b) { if (!a) return b || null; if (!b) return a; return a < b ? a : b; }

function openScanKnown(p) {
  const pack = p.packQty ? convert(p.packQty, p.packUnit || '', p.unit || '') : null;
  const step = pack && pack > 0 ? pack : 1;
  openModal(`
    <h2>${esc(p.name)}</h2>
    <p class="hint">${tt('alreadyInPantry', isLevel(p) ? t(`level_${levelOf(p)}`) : qtyText(num(p.qty) || 0, p.unit) || '0')}${p.packQty ? ` · ${tt('packSize')}: ${esc(packText(p))}` : ''}</p>
    <label>${tt('expiresNewPack')}<input name="expires" type="date"></label>
    <div class="button-row">
      <button class="btn primary" value="ok">＋ ${tt('addPack')}</button>
      <button class="btn" value="delete" formnovalidate>－ ${tt('usedPack')}</button>
      <button class="btn ghost" value="cancel" formnovalidate>${tt('cancel')}</button>
    </div>`, (form, action) => {
    if (isLevel(p)) {
      upsert('pantry', { ...p, level: action === 'delete' ? 'out' : 'ok', ...(action === 'delete' ? {} : { expires: earlier(p.expires, form.expires.value) }) }, { silent: true });
    } else if (action === 'delete') {
      upsert('pantry', { ...p, qty: Math.max(0, round((num(p.qty) || 0) - step)) }, { silent: true });
    } else {
      upsert('pantry', { ...p, qty: round((num(p.qty) || 0) + step), expires: earlier(p.expires, form.expires.value) }, { silent: true });
    }
    ensureLowItems();
    changed();
  });
}

// Pantry items (without this barcode) that look like the scanned product: "Latte" for "Latte intero UHT".
function linkCandidates(name, code) {
  if (!name) return [];
  const words = (x) => normalizeName(x).split(' ').filter((w) => w.length >= 4).map(singular);
  const pw = words(name);
  return live('pantry')
    .filter((p) => !hasCode(p, code))
    .map((p) => ({ p, score: sameFood(p.name, name) ? 3 : words(p.name).filter((w) => pw.includes(w)).length }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || (codesOf(a.p).length - codesOf(b.p).length))
    .slice(0, 3)
    .map((x) => x.p);
}

function scanForm(code, info, state2) {
  const note = state2 === 'loading' ? `<p class="hint"><span class="spinner"></span> ${tt('lookingUp')}</p>`
    : state2 === 'notfound' ? `<p class="hint">${tt('notFoundOff')}</p>`
    : state2 === 'offline' ? `<p class="hint">${tt('offlineLookup')}</p>` : '';
  const u = info.unit || '';
  return `
    <h2>${tt('newProduct')}</h2>
    <p class="hint barcode-no">${info.brand ? `<strong>${esc(info.brand)}</strong> · ` : ''}${tt('barcode')}: ${esc(code)}</p>
    ${note}
    ${(() => {
      const cands = state2 === 'found' ? linkCandidates(info.name, code) : [];
      return cands.length ? `<div class="link-cands"><p>${tt('isItOneOfThese')}</p>${cands.map((p) => `<button type="button" class="btn small" data-action="link-cand" data-id="${esc(p.id)}">🔗 ${esc(p.name)} <small>${esc(qtyText(num(p.qty) || 0, p.unit) || '0')}</small></button>`).join('')}<p class="hint small">${tt('orNewProduct')}</p></div>` : '';
    })()}
    <label>${tt('name')}<input name="name" ${state2 === 'offline' ? '' : 'required'} value="${esc(info.name || '')}" autocomplete="off"></label>
    ${info.brand ? `<input type="hidden" name="brand" value="${esc(info.brand)}">` : '<input type="hidden" name="brand" value="">'}
    <div class="two">
      <label>${tt('packSize')}<input name="qty" inputmode="decimal" value="${esc(info.qty ?? 1)}"></label>
      <label>${tt('unit')}<select name="unit">${UNITS.map((x) => `<option value="${x}" ${x === u ? 'selected' : ''}>${esc(unitOptionLabel(x))}</option>`).join('')}</select></label>
    </div>
    <div class="two">
      <label>${tt('expires')}<input name="expires" type="date"></label>
      <label>${tt('minQty')}<input name="min" inputmode="decimal" placeholder="—"></label>
    </div>
    ${info.found ? `<p class="attrib">${tt('offAttribution')} <a href="https://world.openfoodfacts.org/product/${esc(code)}" target="_blank" rel="noopener">Open Food Facts</a></p>` : ''}
    <div class="button-row">
      <button class="btn primary" value="ok" ${state2 === 'loading' ? 'disabled' : ''}>${tt('addToPantry')}</button>
      <button class="btn" value="cancel" formnovalidate>${tt('cancel')}</button>
    </div>`;
}

function openScanNew(code) {
  let info = { qty: 1, unit: '' };
  let status = 'loading';
  openModal(scanForm(code, info, status), (form) => {
    const nameTyped = form.name.value.trim();
    const pending = status === 'offline' && !nameTyped;
    const name = nameTyped || t('productCode', code);
    const qty = num(form.qty.value) ?? 1;
    const unit = form.unit.value;
    const expires = form.expires.value || null;
    // Same product already in the pantry under that name (added by hand)? Attach the barcode to it.
    const twin = !pending && live('pantry').find((p) => !p.barcode && normalizeName(p.name) === normalizeName(name));
    if (twin) {
      const add = convert(qty, unit, twin.unit || '');
      upsert('pantry', {
        ...twin, ...withCode(twin, code), packQty: qty, packUnit: unit, cat: twin.cat || info.cat || null,
        qty: round((num(twin.qty) || 0) + (add ?? 0)), expires: earlier(twin.expires, expires),
      }, { silent: true });
      toast(t('mergedInto', twin.name));
    } else {
      upsert('pantry', {
        id: uid(), name, brand: form.brand.value || '', qty, unit, packQty: qty, packUnit: unit, barcode: code, barcodes: [code], addedAt: Date.now(),
        expires, min: num(form.min.value), target: null, lookupPending: pending, nameFromCode: !nameTyped, cat: info.cat || null, ...foodFields(name),
      }, { silent: true });
      toast(t('addedToPantry', name));
    }
    ensureLowItems();
    changed();
  });
  if (!navigator.onLine) { status = 'offline'; modal.querySelector('form').innerHTML = scanForm(code, info, status); return; }
  lookupProduct(code, getLang()).then((r) => {
    if (r.found) { info = r; status = 'found'; } else status = 'notfound';
  }).catch(() => { status = 'offline'; }).finally(() => {
    const f = modal.open && modal.querySelector('form');
    if (!f) return;
    // keep anything the user already typed
    const typed = { expires: f.expires?.value, min: f.min?.value };
    f.innerHTML = scanForm(code, info, status);
    if (typed.expires) f.expires.value = typed.expires;
    if (typed.min) f.min.value = typed.min;
    f.querySelector(status === 'found' ? 'input[name=expires]' : 'input[name=name]')?.focus();
  });
  modal.onclick = (e) => {
    const b = e.target.closest('[data-action=link-cand]');
    if (!b) return;
    const p = get('pantry', b.dataset.id);
    if (!p) return;
    const linked = upsert('pantry', {
      ...p, ...withCode(p, code), brand: p.brand || info.brand || '', cat: p.cat || info.cat || null,
      packQty: p.packQty || info.qty || null, packUnit: p.packQty ? p.packUnit : (info.unit || null),
    }, { silent: true });
    changed();
    toast(t('barcodeLinked', p.name));
    openScanKnown(linked);
  };
}

// Products scanned offline get their name once we're back online.
let resolving = false;
async function resolvePendingProducts() {
  if (resolving || !navigator.onLine) return;
  resolving = true;
  try {
    for (const p of live('pantry').filter((x) => x.lookupPending && x.barcode)) {
      let r;
      try { r = await lookupProduct(p.barcode, getLang()); } catch { break; }
      const cur = get('pantry', p.id);
      if (!cur) continue;
      if (r.found && cur.nameFromCode) {
        const unitOk = !cur.unit && r.unit;
        upsert('pantry', {
          ...refood(cur, r.name), name: r.name, brand: r.brand || cur.brand || '', lookupPending: false, nameFromCode: false,
          ...(unitOk ? { qty: round((num(cur.qty) || 1) * r.qty), unit: r.unit, packQty: r.qty, packUnit: r.unit } : {}),
        }, { silent: true });
      } else {
        upsert('pantry', { ...cur, lookupPending: false }, { silent: true });
      }
    }
  } finally { resolving = false; }
  ensureLowItems();
  changed();
}

function openFolderEdit(folder, parentId = null) {
  const isNew = !folder;
  const f = folder || { id: uid(), name: '', parentId };
  let cover = f.cover || null;
  const coverBox = () => {
    const shown = cover || folderCover({ ...f, cover: null });
    return `${shown ? photoTag(shown) : '<span class="no-cover">📁</span>'}
      <div class="cover-actions">
        <label class="btn small"><input type="file" accept="image/*" id="folder-cover-input" hidden>${esc(t('chooseCover'))}</label>
        ${cover ? `<button type="button" class="btn small ghost" data-action="cover-auto">${esc(t('autoCover'))}</button>` : `<small>${esc(t('autoCoverHint'))}</small>`}
      </div>`;
  };
  const refreshCover = () => { const el = modal.querySelector('#cover-box'); if (el) { el.innerHTML = coverBox(); hydrate(el); } };
  openModal(`
    <h2>${esc(t(isNew ? 'newFolder' : 'editFolder'))}</h2>
    <div class="field-label">${esc(t('cover'))}</div>
    <div class="cover-box" id="cover-box"></div>
    <label>${esc(t('name'))}<input name="name" required value="${esc(f.name)}" autocomplete="off"></label>
    <label>${esc(t('insideFolder'))}<select name="parentId">${folderOptions(f.parentId || '', isNew ? new Set() : descendantIds(f.id))}</select></label>
    <div class="button-row">
      <button class="btn primary" value="ok">${esc(t('save'))}</button>
      <button class="btn" value="cancel" formnovalidate>${esc(t('cancel'))}</button>
      ${isNew ? '' : `<button class="btn danger" value="delete" formnovalidate>${esc(t('delete'))}</button>`}
    </div>`, (form, action) => {
    if (action === 'delete') { setTimeout(() => openFolderDelete(f), 0); return; }
    const name = form.name.value.trim();
    if (!name) return;
    upsert('folders', { ...f, name, parentId: form.parentId.value || null, cover }, { silent: true });
    changed();
  });
  refreshCover();
  modal.onchange = async (e) => {
    if (e.target.id !== 'folder-cover-input' || !e.target.files.length) return;
    try { cover = await addPhoto(`folder-${f.id}`, e.target.files[0]); } catch { toast(t('photoError')); }
    refreshCover();
  };
  modal.onclick = (e) => { if (e.target.closest('[data-action=cover-auto]')) { cover = null; refreshCover(); } };
  setTimeout(() => modal.querySelector('input[name=name]')?.focus(), 50);
}

function openFolderDelete(f) {
  const ids = descendantIds(f.id);
  const recipes = live('recipes').filter((r) => ids.has(recipeFolderId(r)));
  const subs = live('folders').filter((x) => x.id !== f.id && ids.has(x.id));
  const parent = f.parentId && folderOf(f.parentId) ? f.parentId : null;
  const parentName = parent ? folderOf(parent).name : t('allRecipes');
  openModal(`
    <h2>${esc(t('deleteFolderTitle', f.name))}</h2>
    <p>${esc(t('folderHolds', recipes.length, subs.length))}</p>
    ${recipes.length || subs.length ? `
    <label class="check"><input type="radio" name="mode" value="keep" checked> <span>${esc(t('deleteKeep', parentName))}</span></label>
    <label class="check"><input type="radio" name="mode" value="all"> <span>${esc(t('deleteAll', recipes.length))}</span></label>` : ''}
    <div class="button-row">
      <button class="btn danger" value="ok">🗑 ${esc(t('delete'))}</button>
      <button class="btn" value="cancel" formnovalidate>${esc(t('cancel'))}</button>
    </div>`, (form) => {
    const all = form.mode?.value === 'all';
    const inside = ids.has(currentFolderId());
    // everything this touches, as it was: "Undo" puts it back
    const snaps = [
      ...(all ? recipes : live('recipes').filter((x) => x.folderId === f.id)).map((x) => ['recipes', { ...x }]),
      ...(all ? subs : live('folders').filter((x) => x.parentId === f.id)).map((x) => ['folders', { ...x }]),
      ['folders', { ...f }],
    ];
    if (all) {
      for (const r of recipes) remove('recipes', r.id);
      for (const x of subs) remove('folders', x.id);
    } else {
      for (const r of live('recipes').filter((x) => x.folderId === f.id)) upsert('recipes', { ...r, folderId: parent }, { silent: true });
      for (const c of live('folders').filter((x) => x.parentId === f.id)) upsert('folders', { ...c, parentId: parent }, { silent: true });
    }
    if (state.settings.importFolder && (state.settings.importFolder === f.id || (all && ids.has(state.settings.importFolder)))) saveSettings({ importFolder: '' });
    remove('folders', f.id);
    if (inside) location.hash = folderHref(parent);
    changed();
    toast(t('folderDeleted'), { undo: () => { for (const [c, x] of snaps) upsert(c, x); changed(); } });
  });
}

const MAX_BOOK = 50 * 1024 * 1024;

function openBookImport() {
  let file = null;
  const folder = folderOf(state.settings.importFolder) ? state.settings.importFolder : '';
  openModal(`
    <h2>📚 ${esc(t('wholeBook'))}</h2>
    <p class="hint">${esc(t('bookIntro'))}</p>
    <label class="btn file-pick">${esc(t('chooseBook'))}<input type="file" id="book-input" accept=".pdf,.epub,application/pdf,application/epub+zip" hidden></label>
    <p class="book-file" id="book-file" aria-live="polite"></p>
    <label>${esc(t('bookTitle'))}<input name="title" id="book-title" autocomplete="off" placeholder="${esc(t('bookTitleAuto'))}"></label>
    <label>📁 ${esc(t('saveIn'))}<select name="folderId">${folderOptions(folder)}</select></label>
    <label class="check"><input type="checkbox" name="makeFolder" checked> <span>${esc(t('bookMakeFolder'))}</span></label>
    ${!isConfigured() ? `<p class="hint warn">${esc(t('bookNeedsGithub'))}</p>` : ''}
    <p class="hint small">${esc(t('bookHow'))}</p>
    <div class="button-row">
      <button class="btn primary" value="ok" disabled>${esc(t('bookStart'))}</button>
      <button class="btn" value="cancel" formnovalidate>${esc(t('cancel'))}</button>
    </div>`, async (form) => {
    if (!file) return;
    const ext = /\.epub$/i.test(file.name) || file.type === 'application/epub+zip' ? 'epub' : 'pdf';
    const id = `b${uid().slice(0, 10)}`;
    const path = `books/${id}.${ext}`;
    await addUpload(path, file);
    upsert('queue', {
      id, type: 'book', file: path, book: form.title.value.trim(), fileName: file.name,
      folderId: form.folderId.value || null, makeFolder: form.makeFolder.checked,
      status: 'pending', addedAt: Date.now(),
    }, { silent: true });
    changed();
    toast(t('bookQueued'));
  });
  modal.onchange = (e) => {
    if (e.target.id !== 'book-input') return;
    const f = e.target.files[0];
    const info = modal.querySelector('#book-file');
    const ok = modal.querySelector('button[value=ok]');
    file = null;
    ok.disabled = true;
    if (!f) { info.textContent = ''; return; }
    if (!/\.(pdf|epub)$/i.test(f.name) && !/pdf|epub/.test(f.type)) { info.innerHTML = `<span class="warn">${esc(t('errBookFormat'))}</span>`; return; }
    if (f.size > MAX_BOOK) { info.innerHTML = `<span class="warn">${esc(t('bookTooBig', Math.round(f.size / 1048576)))}</span>`; return; }
    file = f;
    info.textContent = `${f.name} · ${(f.size / 1048576).toFixed(1).replace('.', getLang() === 'en' ? '.' : ',')} MB`;
    const title = modal.querySelector('#book-title');
    if (!title.value) title.value = f.name.replace(/\.(pdf|epub)$/i, '').replace(/[-_]+/g, ' ').trim();
    ok.disabled = false;
  };
}

async function addPhotos(files) {
  const edit = ui.edit;
  edit.busy = true;
  refreshPhotoStrip();
  for (const f of files) {
    try { edit.photos.push(await addPhoto(edit.id, f)); } catch { toast(t('photoError')); }
  }
  edit.busy = false;
  if (ui.edit === edit) refreshPhotoStrip();
}

function queueImport(url) {
  if (!/^https?:\/\//i.test(url)) return;
  upsert('queue', { id: uid(), url, status: 'pending', addedAt: Date.now(), folderId: targetFolderId() }, { silent: true });
  changed();
}

function saveRecipe(form) {
  const id = ui.edit?.id || (form.dataset.id === 'new' ? uid() : form.dataset.id);
  const prev = get('recipes', id) || { createdAt: Date.now() };
  upsert('recipes', {
    ...prev, id,
    title: form.title.value.trim(),
    url: form.url.value.trim(),
    servings: Math.max(1, parseInt(form.servings.value, 10) || 4),
    time: form.time.value.trim(),
    prepMin: form.prepMin.value.trim() === '' ? undefined : Math.max(0, Math.round(+form.prepMin.value)),
    waitMin: form.waitMin.value.trim() === '' ? undefined : Math.max(0, Math.round(+form.waitMin.value)),
    image: form.image.value.trim(),
    ingredients: editIngredients(),
    steps: editSteps(),
    stepPhotos: editStepPhotos(),
    notes: form.notes.value.trim(),
    cuisine: form.cuisine ? form.cuisine.value.trim() : prev.cuisine,
    ...editTags(),
    folderId: form.folderId.value || null,
    source: form.sourceType.value ? {
      type: form.sourceType.value,
      book: form.sourceType.value === 'book' ? form.book.value.trim() : '',
      page: form.sourceType.value === 'book' ? form.page.value.trim() : '',
    } : null,
    sourcePhotos: prev.sourcePhotos || ui.prefillSource?.sourcePhotos || [],
    imageCredit: ui.edit?.imageCredit || null,
    photoTried: prev.photoTried || (ui.edit?.photos?.length ? Date.now() : undefined),
    review: false,
    photos: [...(ui.edit?.photos || [])],
    parsed: true,
    // written by hand: one of yours; pasted, from a photo or a failed import: to try
    stage: prev.stage || (['fav', 'try'].includes(form.elements.stage?.value) ? form.elements.stage.value : (ui.prefillSource || ui.prefillUrl ? 'try' : 'fav')),
  }, { silent: true });
  // a picture from the web the phone couldn't download: the GitHub job keeps a copy
  const pend = ui.edit?.pendingImage;
  if (pend && form.image.value.trim() === pend.url && isConfigured()) {
    upsert('queue', { id: `im${uid().slice(0, 8)}`, type: 'image', recipeId: id, url: pend.url, referer: pend.referer || '', credit: pend.credit || null, status: 'pending', addedAt: Date.now() }, { silent: true });
  }
  ui.prefillUrl = '';
  ui.prefillSource = null;
  editMarkClean();
  ui.edit = null;
  delete ui.servings[id];
  location.hash = `#/recipe/${encodeURIComponent(id)}`;
  changed();
}

// ---------- connection: switching repositories safely (same as Everyday v25) ----------

/** Empty this device: every collection, the photos, what's waiting to upload. Settings (repo, token, language) stay. */
async function wipeLocalData() {
  // a sync still on its way must not bring the data back while the device empties
  await pauseSync();
  try {
    await emptyCollections();
    for (const k of await kvKeys('img:')) await kvDel(k);
    await kvDel('pendingPhotos');
    clearPhotoCache();
    await clearFileCache();
    await saveMeta({ dirty: false, lastSync: null, lastError: null, fileSizes: null });
  } finally { resumeSync(); }
  ui.edit = null; ui.sel = null; ui.listQ = ''; ui.pantryQ = ''; ui.putaway = null; ui.filters = null; ui.search = '';
}

async function deviceHasData() {
  // the app's own bookkeeping (stagesV1) doesn't make a device "hold data"
  return COLLECTIONS.some((c) => live(c).filter((x) => !(c === 'prefs' && ['stagesV1', 'contract', 'staplesAsked', 'catCleanV1', 'trips'].includes(x.id))).length > 0) || (await kvKeys('img:')).length > 0;
}

async function saveGithub(form) {
  const prev = state.settings;
  const typed = form.token.value.trim();
  const next = {
    owner: form.owner.value.trim(), repo: form.repo.value.trim(),
    // the token field is usually left empty when only owner/repo change: keep the token
    token: typed || prev.token, branch: form.branch.value.trim() || 'main',
  };
  const same = (a, b) => String(a || '').toLowerCase() === String(b || '').toLowerCase();
  const switching = prev.owner && prev.repo && (!same(prev.owner, next.owner) || !same(prev.repo, next.repo)) && await deviceHasData();
  if (!switching) { await connectTo(next, false); return; }
  // another repository and this device holds data: ask, or the old data would be uploaded into it
  openModal(`
    <h2>${esc(t('switchRepoTitle'))}</h2>
    <p class="hint">${esc(`${prev.owner}/${prev.repo} → ${next.owner}/${next.repo}`)}</p>
    <div class="choice-list">
      <button type="button" class="btn primary" data-choice="fresh">${esc(t('switchRepoFresh'))}</button>
      <button type="button" class="btn" data-choice="keep">${esc(t('switchRepoKeep'))}</button>
    </div>
    <div class="button-row"><button class="btn ghost" value="cancel" formnovalidate>${esc(t('cancel'))}</button></div>`, () => {});
  modal.onclick = (e) => {
    const b = e.target.closest('[data-choice]');
    if (!b) return;
    const fresh = b.dataset.choice === 'fresh';
    modal.close();
    connectTo(next, fresh);
  };
}

async function connectTo(next, fresh) {
  if (fresh) await wipeLocalData();
  await saveSettings({ ...next, verified: false });
  const res = await testConnection();
  ui.connMsg = res.ok ? 'connected' : `err_${res.error}`;
  if (res.ok) { await saveSettings({ verified: true }); ui.ghEdit = false; }
  render();
  if (res.ok) {
    await runSync();
    ui.connMsg = state.meta.lastError ? `err_${state.meta.lastError}` : 'connected';
    render();
  }
}

async function shareList() {
  const line = (i) => `• ${[qtyText(i.qty, i.unit), i.name].filter(Boolean).join(' ')}`;
  const text = listGroups(live('shopping').filter((i) => !i.checked))
    .map(([, label, items]) => [label, ...items.map(line)].filter(Boolean).join('\n')).join('\n\n');
  if (navigator.share) {
    try { await navigator.share({ title: t('tabList'), text }); return; } catch { /* cancelled */ return; }
  }
  try { await navigator.clipboard.writeText(text); toast(t('copied')); } catch { /* ignore */ }
}

function exportData() {
  const data = {};
  for (const c of COLLECTIONS) data[c] = state[c];
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `ricette-backup-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

function applyLang(code) {
  setLang(code || detectLang());
  setDecimalSeparator(getLang() === 'en' ? '.' : ',');
}

// Links shared to the installed app (Android share sheet) arrive as ?url= or ?text=
function handleShareTarget() {
  const params = new URLSearchParams(location.search);
  const candidate = params.get('url') || params.get('text') || '';
  if (shareIn(candidate)) history.replaceState(null, '', location.pathname + '#/recipes');
}

// A link shared into the app goes into the import queue. The Android app also calls this while it's open (v60).
function shareIn(text) {
  const match = String(text || '').match(/https?:\/\/\S+/);
  if (!match) return false;
  queueImport(match[0]);
  saveSettings({ recipeSeg: 'try' });
  return true;
}
window.ricetteShare = (text) => { if (shareIn(text)) location.hash = '#/recipes'; };

// ---------- start ----------

// Served from https://<user>.github.io/<repo>/ → the data lives in that same repo.
async function autoConfigure() {
  const s = state.settings;
  if (s.owner && s.repo) return;
  const host = location.hostname;
  if (!host.endsWith('.github.io')) return;
  const owner = host.slice(0, -'.github.io'.length);
  const repo = location.pathname.split('/').filter(Boolean)[0] || `${owner}.github.io`;
  await saveSettings({ owner: s.owner || owner, repo: s.repo || repo });
}

async function start() {
  setupEditView({ ui, modal, uid, withFoods, parseIngs, ingredientsOf, grip, openModal, foodState, foodFieldHtml, foodFieldClick, wireFoodField, applyFoodChoice, deptGuess: (name) => deptOf({ name }), nutritionLine, autoTags, tagDefs, autoLabel, folderOf, folderOptions, recipeFolderId, folderHref, countryName, booksDatalist, photoStrip, photoTag, lookForDishPhoto, deleteRecipeUndoable });
  setupRecipeView({ ui, modal, stageOfR, tagDefs, tagLabel, nutritionOf, nutritionBox, folderHref, recipeFolderId, folderOf, coverOf, photoTag, timesLine, sourceLabel, ingredientsOf, servingsFor, openModal, changed, setStage, deleteRecipeUndoable, folderOptions });
  await load();
  keepStorage();
  refreshUserFoods();
  await autoConfigure();
  applyLang(state.settings.lang);
  applyTheme();
  renderShell();
  render();
  handleShareTarget();
  ensureLowItems({ quiet: true });
  if (!isConfigured()) migrateStages(); // connected devices do it after a sync, on fresh data
  onChange((kind) => { if (COLLECTIONS.includes(kind) || kind === 'meta') renderIfSafe(); else if (kind === 'meta-time') updateSyncBadge(); });
  window.addEventListener('hashchange', () => {
    // leaving the editor with unsaved changes: back to it, then ask
    if (ui.edit && route().name !== 'edit' && editIsDirty()) {
      const target = location.hash;
      history.replaceState(null, '', `#/edit/${ui.edit.route}`);
      confirmLeaveEdit().then((ok) => { if (ok) location.hash = target; });
      return;
    }
    if (ui.sheet && modal.open) modal.close();
    // "Con la dispensa" lasts while you stay with the recipes (and their pages)
    if (!['recipes', 'folder', 'recipe', 'edit', 'suggest'].includes(route().name)) ui.withPantry = false;
    if (route().name !== 'edit') ui.edit = null;
    if (route().name !== 'list') { ui.sel = null; ui.listQ = ''; ui.tripOnly = false; }
    if (route().name !== 'pantry') ui.pantryQ = '';
    window.scrollTo(0, 0);
    render();
  });
  // v48: crossing 1100 px swaps between one column (panels and sheets) and three (left panel, right column)
  WIDE.addEventListener('change', () => { ui.ctxAdd = false; if (!modal.open) render(); });
  window.addEventListener('online', () => { runSync(); resolvePendingProducts(); });
  window.addEventListener('offline', () => updateSyncBadge());
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') runSync(); });
  $('#sync').addEventListener('click', runSync);
  // the name at the top: back to all recipes (already there: back to the top, filters kept)
  $('#app-title').addEventListener('click', (e) => {
    if ((location.hash || '#/recipes') === '#/recipes') { e.preventDefault(); window.scrollTo({ top: 0, behavior: 'smooth' }); }
  });
  runSync().then(localReminder);
  resolvePendingProducts();
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') localReminder(); });
  // Poll: every minute, every 15 s while imports are pending.
  setInterval(() => {
    if (document.visibilityState !== 'visible') return;
    const pending = live('queue').some((q) => q.status === 'pending');
    const now = Date.now();
    if ((pending && !serverOn()) || now - (start.lastPoll || 0) > 60_000) { start.lastPoll = now; runSync(); }
  }, 15_000);
  startLive(runSync);
  startNeighbours();
  // leaving the app: what is waiting goes now, before the phone puts it to sleep
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden' && serverOn() && pendingCount()) runSync(); });
  setupUpdates();
}

// ---------- app updates ----------

function showUpdateBar(worker, downloadUrl) {
  let bar = $('#update-bar');
  if (!bar) {
    bar = document.createElement('div');
    bar.id = 'update-bar';
    bar.setAttribute('role', 'status');
    document.body.append(bar);
  }
  bar.innerHTML = `<span>${esc(t('updateReady'))}</span><button class="btn small primary" type="button">${esc(t('updateNow'))}</button>`;
  bar.querySelector('button').onclick = () => {
    if (downloadUrl) { location.href = downloadUrl; return; } // Android app: the new APK, opened in the browser
    bar.querySelector('button').disabled = true;
    ui.reloadOnUpdate = true;
    worker.postMessage({ type: 'SKIP_WAITING' });
  };
}

async function setupUpdates() {
  if (NATIVE) { apkUpdates(); return; }
  if (!('serviceWorker' in navigator)) return;
  let reg;
  try { reg = await navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }); } catch { return; }
  const watch = (w) => {
    if (!w) return;
    const ready = () => { if (w.state === 'installed' && navigator.serviceWorker.controller) showUpdateBar(w); };
    ready();
    w.addEventListener('statechange', ready);
  };
  if (reg.waiting && navigator.serviceWorker.controller) {
    // opened from scratch while a new version was waiting: use it straight away
    ui.reloadOnUpdate = true;
    reg.waiting.postMessage({ type: 'SKIP_IF_ALONE' });
  }
  watch(reg.waiting);
  watch(reg.installing);
  reg.addEventListener('updatefound', () => watch(reg.installing));
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (ui.reloadOnUpdate) { ui.reloadOnUpdate = false; location.reload(); }
  });
  // An installed app can stay open for days: look for a new version now and then.
  const check = () => { if (navigator.onLine) reg.update().catch(() => {}); };
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') check(); });
  setInterval(check, 30 * 60 * 1000);
}

// v60: a browser may clear a site's storage when the phone runs low on space (Firefox does, for sites it hasn't
// been told to keep). That takes the offline copy of the app and the changes not yet synced with it. Ask to keep it.
// The Android app keeps its data like any app, so it doesn't need this.
async function keepStorage() {
  if (NATIVE || !navigator.storage?.persist) return;
  try { if (!(await navigator.storage.persisted())) await navigator.storage.persist(); } catch { /* not allowed here */ }
}

// v60, Android app: look for a newer APK (at most every 6 hours, only online) and offer it in the update bar.
// Tapping it opens the download in the browser; installing it over this one keeps the data.
const versionParts = (v) => String(v || '').replace(/^\D+/, '').split('.').map((n) => Number(n) || 0);
function newerVersion(a, b) {
  const x = versionParts(a); const y = versionParts(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
  return false;
}
function apkUpdates() {
  const check = async () => {
    if (!navigator.onLine || Date.now() - (apkUpdates.last || 0) < 6 * 3600 * 1000) return;
    apkUpdates.last = Date.now();
    try {
      const res = await fetch(APK_RELEASES, { headers: { Accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(15_000) });
      if (!res.ok) return;
      const rel = await res.json();
      const apk = (rel.assets || []).find((a) => /\.apk$/i.test(a.name));
      if (!apk || !newerVersion(rel.tag_name, APP_VERSION)) return;
      showUpdateBar(null, apk.browser_download_url);
    } catch { /* offline or GitHub busy: next time */ }
  };
  check();
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') check(); });
}

start();
