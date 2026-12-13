// Runs inside the Facebook tab. Ported from the app's Selenium steps.
(() => {
if (globalThis.__sub) return;
const T = 90000, MENU_T = 30000;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const norm = v => String(v ?? '').replace(/\s+/g, ' ').trim();
const low = v => norm(v).toLowerCase();
const color = v => low(v).replace(/colour/g, 'color');
const $$ = (q, root = document) => [...root.querySelectorAll(q)];
const visible = el => !!el && el.isConnected && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
const enabled = el => !!el && !el.disabled && low(el.getAttribute('aria-disabled')) !== 'true';
const textOf = el => el.innerText ?? el.textContent ?? '';
async function until(fn, timeout, message, poll = 300) {
  const end = Date.now() + timeout;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() >= end) throw new Error(message || 'Facebook took too long to respond.');
    await sleep(poll);
  }
}
const send = async m => {
  const r = await chrome.runtime.sendMessage({ from: 'page', ...m });
  if (!r || r.error) throw new Error(r?.error || 'Sub did not answer.');
  return r.value;
};
const log = (message, extra) => { send({ op: 'log', message, extra }).catch(() => {}); };

// ---- input: real (debugger) clicks and keys, with DOM clicks as the fallback ----
const native = {
  async click(el, extra = {}) {
    el.scrollIntoView({ block: 'center', behavior: 'instant' });
    await sleep(120);
    const r = el.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
    const hit = document.elementFromPoint(x, y);
    if (!hit || !el.contains(hit)) throw new Error('The control is covered by something else.');
    await send({ op: 'input', kind: 'click', x, y, ...extra });
    await sleep(80);
  },
  type: text => send({ op: 'input', kind: 'type', text: String(text) }),
  press: (key, ctrl = false) => send({ op: 'input', kind: 'key', key, ctrl }),
};
const jsClick = el => {
  el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
  el.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
  el.click();
};
async function clickSafely(el) {
  try { await native.click(el); } catch { el.click(); }
}
async function typeOver(el, text) {
  await native.click(el).catch(() => {});
  el.focus();
  await native.press('a', true);
  await native.press('Backspace');
  await native.type(text);
}
async function replaceByKeyboard(el, text, clear) {
  await native.click(el).catch(() => {});
  el.focus();
  await native.press('a', true);
  if (clear) {
    await native.press('Backspace');
    await sleep(60);
    if (norm(el.value ?? textOf(el))) throw new Error('the old value came back after clearing');
  } else if (!(el.selectionStart === 0 && el.selectionEnd === el.value.length)) throw new Error('the old value could not be selected');
  await native.type(text);
  await native.press('Tab');
}
function setValue(el, value, inputType) {
  el.focus();
  if (el.matches('input,textarea')) {
    const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value);
  } else el.textContent = value;
  el.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true, inputType, data: value }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
  el.blur();
}

// ---- Selling page ----
let cards = [];
const MORE = '[role="button"][aria-label^="More options for "]';
const realItem = h => h.includes('/marketplace/item/') || h.includes('listing_id');
const sources = root => $$('img', root).map(i => i.currentSrc || i.src).filter(Boolean);
function scan(images = true) {
  const out = [];
  for (const box of $$('input[aria-label="Select Listing"]')) {
    let row = box.parentElement;
    const shared = n => !n || n === document.body || $$('input[aria-label="Select Listing"]', n).length > 1;
    // Stop before a parent that holds several listings, so a card without a photo is still its own row.
    while (row && row !== document.body && !(row.querySelector(MORE) && (!images || row.querySelector('img') || shared(row.parentElement)))) row = row.parentElement;
    if (!row || row === document.body) continue;
    const label = b => norm(b.getAttribute('aria-label'));
    const title = $$('[role="button"][aria-label]', row).find(b => label(b) && !label(b).startsWith('More options for '));
    out.push({ source: 'row', el: title || row, title: title ? label(title) : '', text: textOf(row),
      href: $$('a[href]', row).map(a => a.href).find(realItem) || '', images: sources(row) });
  }
  if (!out.length) {
    for (const a of $$('a[href*="/marketplace/item/"],a[href*="listing_id"]').filter(visible)) {
      const card = a.closest('[role="article"],[role="button"]') || a;
      out.push({ source: 'link', el: a, title: norm(textOf(a)) || norm(a.getAttribute('aria-label')), text: textOf(card), href: a.href, images: sources(card) });
    }
    for (const s of $$('span').filter(e => low(e.textContent).includes('listed on'))) {
      const card = s.closest('[role="button"]');
      if (!card || !visible(card) || out.some(o => o.el === card)) continue;
      out.push({ source: 'card', el: card, title: norm(card.getAttribute('aria-label')), text: textOf(card),
        href: $$('a[href]', card).map(a => a.href).find(realItem) || '', images: sources(card) });
    }
  }
  cards = out.map(o => o.el);
  return out.map(({ el, ...o }, index) => ({ ...o, index }));
}
async function clickCard(index) {
  const el = cards[index];
  if (!el?.isConnected) throw new Error('The listing card disappeared before it could be opened.');
  await clickSafely(el);
}
const inventoryState = () => ({
  url: location.href, main: !!document.querySelector('[role="main"]'), cards: scan(false),
  empty: /you haven.t listed anything|you have no listings|no listings yet|no listings found|no results found|couldn.t find/i
    .test(document.querySelector('[role="main"]')?.innerText || ''),
  // Facebook's own error page in place of the list. It is not the end of the list.
  broken: $$('span,div,h1,h2').some(e => visible(e) && /^sorry, something went wrong\.?$/.test(low(e.textContent))),
});
const byText = (text, tags = 'span,div') => $$(tags).filter(e => low(e.textContent) === text).map(e => e.closest('[role="button"]')).find(b => b && visible(b));
async function openManage(timeout = 20000) {
  try {
    await clickSafely(await until(() => $$('[aria-label="Manage listings" i]').find(visible) || byText('manage listings'), timeout));
    await until(() => { const s = inventoryState(); return s.cards.length || s.empty || s.broken; }, timeout);
    return true;
  } catch { return false; }
}
/** Selling page "Status" filter; word is "available" or "sold". */
async function setFilter(word, timeout = 45000) {
  const radios = () => $$('[role="radio"]').filter(r => [r.getAttribute('aria-label'), r.textContent, r.closest('label')?.textContent].some(t => low(t).includes(word)));
  const opener = name => $$('[role="button"]').find(b => visible(b) && enabled(b) && low(b.getAttribute('aria-label')) === name) || byText(name, 'span');
  try {
    await until(async () => {
      if (radios().some(visible)) return true;
      const b = opener('status') || opener('filters');
      if (b && b.getAttribute('aria-expanded') !== 'true') { await clickSafely(b); await sleep(800); }
      return radios().some(visible);
    }, timeout);
    const r = radios().find(visible);
    if (r.getAttribute('aria-checked') !== 'true') await clickSafely(r);
    await until(() => radios().some(x => x.getAttribute('aria-checked') === 'true'), timeout);
    await sleep(1500);
    await until(() => { const s = inventoryState(); return s.cards.length || s.empty || s.broken; }, timeout);
    return true;
  } catch { return false; }
}
const scrollInfo = () => ({ height: Math.max(document.body.scrollHeight, document.documentElement.scrollHeight), y: Math.round(scrollY) });
function scrollStep() { const s = scrollInfo(); scrollBy({ top: Math.max(500, innerHeight * 0.8), behavior: 'instant' }); return s; }
const scrollToY = y => { scrollTo({ top: y, behavior: 'instant' }); };

const idIn = url => (String(url || '').match(/\/marketplace\/item\/(\d+)/) || String(url || '').match(/[?&]listing_id=(\d+)/) || [])[1] || '';
/** Which listing the clicked card opened. Empty id = not certain. */
function opened() {
  const dialog = $$('[role="dialog"]').filter(visible).pop();
  const edits = $$('a[href*="/marketplace/edit/"]', dialog || document).filter(a => idIn(a.href));
  const editIds = new Set(edits.map(a => idIn(a.href)));
  const itemIds = new Set(dialog ? $$('a[href*="/marketplace/item/"]', dialog).map(a => idIn(a.href)).filter(Boolean) : []);
  let id = '';
  if (editIds.size === 1) [id] = editIds;
  else if (!editIds.size) id = idIn(location.href) || (itemIds.size === 1 ? [...itemIds][0] : '');
  const headings = [...(dialog ? $$('h1,[role="heading"]', dialog) : []), ...$$('h1')].filter(visible).map(h => norm(textOf(h)));
  return { id, editHref: edits[0]?.href || '', headings };
}

function searchBox() {
  const want = 'search your listings';
  const ok = i => visible(i) && enabled(i);
  return $$('input').find(i => ok(i) && [i.placeholder, i.getAttribute('aria-label'), i.closest('label')?.textContent].some(t => low(t).includes(want)))
    || $$('input[role="searchbox"]').find(ok);
}
async function searchSelling(query) {
  const box = await until(searchBox, 45000, 'Facebook did not show the listing search box.');
  try { await typeOver(box, query); } catch { setValue(box, query, 'insertText'); box.focus(); }
  await native.press('Enter').catch(() => {});
  await sleep(1000);
}
/** Returns only after Facebook's confirmation has gone away. */
async function deleteOpened(expectedId) {
  const iconByText = () => {
    for (const t of $$('span,div').filter(e => low(e.textContent) === 'delete listing')) {
      for (let n = t; n && n !== document.body; n = n.parentElement) {
        if (n.matches('[role="button"]')) { if (visible(n) && enabled(n)) return n; break; }
        const found = $$('[role="button"]', n);
        if (found.length) { if (found.length === 1 && visible(found[0]) && enabled(found[0])) return found[0]; break; }
      }
    }
    return null;
  };
  const control = await until(() => $$('[role="button"]').find(b => visible(b) && enabled(b) && low(b.getAttribute('aria-label')) === 'delete marketplace listing') || iconByText(),
    45000, 'Facebook did not show the Delete listing button.', 400);
  // Last check before anything irreversible.
  if (opened().id !== expectedId) throw new Error('The opened listing is not the one to delete. Nothing was deleted.');
  await send({ op: 'verifyAccount' });
  await clickSafely(control);
  const confirm = await until(() => $$('[role="button"]').filter(b => b !== control && visible(b) && enabled(b) && !b.closest('[aria-hidden="true"]')
    && (low(b.getAttribute('aria-label')) === 'delete' || $$('span,div', b).some(e => low(e.textContent) === 'delete'))).pop(),
    45000, 'Facebook did not ask to confirm the deletion.', 400);
  await clickSafely(confirm);
  await sleep(5000);
  await until(() => !visible(confirm), 45000, 'Facebook did not confirm the deletion.', 400);
  return true;
}

// ---- reading one listing ----
const CDN = u => { try { const x = new URL(u); return x.protocol === 'https:' && x.hostname.endsWith('.fbcdn.net'); } catch { return false; } };
const bestSrc = img => {
  const set = (img.getAttribute('srcset') || '').split(',').map(p => p.trim().split(/\s+/)).filter(p => /^\d+w$/.test(p[1] || ''))
    .sort((a, b) => parseInt(b[1]) - parseInt(a[1]));
  return [set[0]?.[0], img.currentSrc, img.src].find(u => u && CDN(u)) || '';
};
const photoKey = u => { try { return (new URL(u).pathname.match(/\/(\d+_\d+_\d+_[a-z])\.(?:jpe?g|png|webp)$/i) || ['', ''])[1].toLowerCase(); } catch { return ''; } };
function* objects(v) {
  if (Array.isArray(v)) for (const x of v) yield* objects(x);
  else if (v && typeof v === 'object') { yield v; for (const x of Object.values(v)) yield* objects(x); }
}
function* pageData() {
  for (const s of $$('script[type="application/json"]')) {
    let data;
    try { data = JSON.parse(s.textContent); } catch { continue; }
    yield* objects(data);
  }
}
async function readPublic(id) {
  if (idIn(location.href) !== id) throw new Error('The listing page did not open.');
  const first = await until(() => document.querySelector('img[alt^="Product photo of "]'), 30000, 'Facebook did not show the listing photos.');
  const q = '[role="button"][aria-label^="View photo "]';
  let root = first.parentElement, best = null, count = 0;
  for (let n = root; n && n !== document.body; n = n.parentElement) {
    const c = n.querySelectorAll(q).length;
    if (c > count) { best = n; count = c; }
    if (c > 1) break;
  }
  root = best || root;
  let imgs = $$(q, root).map(b => b.querySelector('img')).filter(Boolean);
  if (!imgs.length) imgs = [first];
  const photos = new Map();
  for (const i of imgs) {
    const url = bestSrc(i), k = photoKey(url) || url;
    if (url && !photos.has(k)) photos.set(k, { url, size: i.naturalWidth * i.naturalHeight });
  }
  const videos = [];
  for (const o of pageData()) {
    const u = o.uri || o.url || o.src, k = typeof u === 'string' ? photoKey(u) : '';
    if (k && photos.has(k) && CDN(u) && (o.width | 0) * (o.height | 0) > photos.get(k).size) photos.set(k, { url: u, size: o.width * o.height });
    if (String(o.id) === id) for (const list of [o.listing_videos, o.videos]) for (const v of objects(list)) {
      const hd = v.browser_native_hd_url || v.playable_url_quality_hd;
      if (hd && CDN(hd) && !videos.includes(hd)) videos.push(hd);
    }
  }
  const videoErrors = [], text = summary();
  if (!videos.length) {
    const shown = scope => $$('video', scope).filter(visible).flatMap(v => [v.currentSrc, v.src, ...$$('source', v).map(s => s.src)]).filter(CDN);
    videos.push(...shown(root));
    const labels = $$('[role="button"][aria-label]', root).map(b => b.getAttribute('aria-label')).filter(l => /^View video(?: \d+)?$/i.test(l));
    for (const label of labels.slice(0, 5)) {
      try {
        await clickSafely($$('[role="button"][aria-label]').find(b => b.getAttribute('aria-label') === label));
        videos.push(await until(() => shown(document)[0], 30000));
      } catch { videoErrors.push('A video on this listing could not be saved.'); }
    }
  }
  return { photos: [...photos.values()].map(p => p.url), videos: [...new Set(videos)], videoErrors, summary: text };
}
/** Public-page details, used only when Facebook offers no edit form (some sold listings). */
function summary() {
  const out = {};
  const set = (k, v) => { v = norm(v); if (v && !out[k]) out[k] = v; };
  for (const h of $$('h1')) {
    const m = norm(textOf(h)).match(/^(\d{4})\s+(\S+)(?:\s+(.+))?$/);
    if (m) { set('year', m[1]); set('make', m[2]); set('model', m[3]); break; }
  }
  const main = document.querySelector('[role="main"]') || document.body;
  for (const e of $$('span,p,h2', main)) {
    const v = norm(textOf(e));
    if (!v || v.length > 200) continue;
    if (/^(?:[A-Z]{2,3}\s?\$?|[$£€])\s*\d[\d,]*(?:\.\d{1,2})?$/.test(v)) set('price', v);
    set('mileage', v.match(/(?:driven|mileage)\s*[: ]\s*([\d,]+)\s*(?:miles?|km|kilomet)/i)?.[1]);
    set('transmission', v.match(/\b((?:automatic|manual) transmission)\b/i)?.[1]);
    set('exterior_color', v.match(/exterior\s+colou?r\s*:\s*(.*?)(?:\s*·\s*interior|$)/i)?.[1]);
    set('interior_color', v.match(/interior\s+colou?r\s*:\s*(.+)$/i)?.[1]);
    set('fuel_type', v.match(/fuel\s+type\s*:\s*(.+)$/i)?.[1]);
  }
  const head = $$('h2', main).find(h => /seller['’]s description/i.test(h.textContent));
  const d = head && $$('span', main).find(s => (head.compareDocumentPosition(s) & Node.DOCUMENT_POSITION_FOLLOWING) && norm(textOf(s)).length >= 20);
  if (d) out.description = textOf(d).trim();
  return out;
}

const LABELS = { vehicle_type: 'Vehicle type', year: 'Year', make: 'Make', model: 'Model', mileage: 'Mileage', price: 'Price',
  body_style: 'Body style', exterior_color: 'Exterior color', interior_color: 'Interior color', vehicle_condition: 'Vehicle condition',
  fuel_type: 'Fuel type', transmission: 'Transmission', description: 'Description', location: 'Location',
  clean_title: 'This vehicle has a clean title.', vin: 'VIN', trim: 'Trim' };
const EDITABLE = 'textarea,input:not([type="hidden"]),[contenteditable="true"]';

function descriptionControl() {
  const is = t => /^description(?:\s*[:*(]|\s+\(?optional\)?|$)/i.test(low(t));
  const vis = el => visible(el) && !el.closest('[aria-hidden="true"],[inert]');
  const controls = $$(EDITABLE).filter(vis).filter(el => !el.closest('[role="listbox"]'));
  const found = [];
  for (const el of controls) {
    let score = 0;
    if (is(el.getAttribute('aria-label'))) score = 120;
    if (is((el.getAttribute('aria-labelledby') || '').split(/\s+/).map(i => document.getElementById(i)?.textContent || '').join(' '))) score = Math.max(score, 115);
    if ([...(el.labels || [])].some(l => is(l.textContent))) score = Math.max(score, 110);
    if (/description/i.test(el.getAttribute('name') || '')) score = Math.max(score, 90);
    if (is(el.getAttribute('placeholder'))) score = Math.max(score, 85);
    for (let n = el.parentElement, d = 0; n && d < 5; n = n.parentElement, d++) {
      if ($$(EDITABLE, n).filter(vis).length !== 1) break;
      if ($$('span,label', n).filter(vis).some(l => is(l.textContent))) { score = Math.max(score, 100 - d); break; }
    }
    if (score) found.push({ el, score: score + (el.closest('[role="dialog"]') ? 3 : 0) + (el.tagName === 'TEXTAREA' || el.isContentEditable ? 2 : 0),
      ok: !el.readOnly && enabled(el) });
  }
  found.sort((a, b) => b.ok - a.ok || b.score - a.score);
  if (found.length) return found[0].el;
  const areas = controls.filter(e => e.tagName === 'TEXTAREA');
  const named = e => norm(e.getAttribute('aria-label')) || norm(e.getAttribute('name')) || [...(e.labels || [])].some(l => norm(l.textContent));
  return areas.length === 1 && !named(areas[0]) ? areas[0] : null;
}
/** Every form field's live value and state: read | empty | disabled | unavailable. */
function snapshot() {
  const vis = el => visible(el) && !el.closest('[hidden],[aria-hidden="true"]');
  const root = $$('[role="dialog"],[role="main"]').filter(vis).reverse().find(e => e.querySelector(EDITABLE)) || document;
  const boxes = $$('label,[role="combobox"]', root).filter(vis), controls = $$(EDITABLE, root).filter(vis), out = {};
  const named = el => el.getAttribute('aria-label') || (el.getAttribute('aria-labelledby') || '').split(/\s+/).map(i => document.getElementById(i)?.textContent || '').join(' ').trim()
    || [...(el.labels || [])].map(l => l.textContent).join(' ');
  for (const [key, label] of Object.entries(LABELS)) {
    const value = (v, off) => { v = String(v ?? '').trim(); out[key] = { value: v, state: off ? 'disabled' : v ? 'read' : 'empty' }; };
    if (key === 'description') {
      const el = descriptionControl();
      if (!el) out[key] = { value: '', state: 'unavailable' };
      else value(el.matches('input,textarea') ? el.value : textOf(el), el.readOnly || !enabled(el));
      continue;
    }
    const target = color(label);
    const match = v => color(v) === target || (key === 'vehicle_condition' && color(v) === 'condition') || (key === 'mileage' && color(v) === 'odometer');
    let box = boxes.find(el => match(el.getAttribute('aria-label')) || $$('span', el).some(s => match(s.textContent)));
    let c = controls.find(el => match(named(el)));
    if (!c && key === 'clean_title') c = [...controls.filter(e => e.type === 'checkbox'), ...$$('[role="checkbox"]', root).filter(vis)]
      .find(e => color(named(e) || e.closest('label')?.textContent || e.parentElement?.parentElement?.textContent).includes(target));
    if (!c && box) c = $$(EDITABLE, box).find(vis);
    if (!box && c) box = c.closest('label') || c;
    if (!box && !c) { out[key] = { value: '', state: 'unavailable' }; continue; }
    let v;
    if (c) v = c.type === 'checkbox' || c.getAttribute('role') === 'checkbox' ? (c.checked || c.getAttribute('aria-checked') === 'true' ? 'Yes' : 'No') : c.value ?? textOf(c);
    else {
      const copy = box.cloneNode(true);
      $$('span', copy).filter(s => match(s.textContent)).forEach(s => s.remove());
      v = norm(copy.textContent);
      if (match(v)) v = '';
    }
    if (/^(select|choose)(\s|$)/i.test(v)) v = '';
    value(v, !enabled(box) || (c && !enabled(c)));
  }
  return out;
}
async function readEdit() {
  let before = '', since = 0, snap;
  await until(() => {
    snap = snapshot();
    if (!snap.price.value || Object.values(snap).filter(v => v.state !== 'unavailable').length < 3) { before = ''; return false; }
    const now = JSON.stringify(snap);
    if (now !== before) { before = now; since = Date.now(); return false; }
    return Date.now() - since >= 1500;
  }, 45000, 'The Facebook edit form did not finish loading.', 500);
  for (let i = 0; i < 8; i++) {
    scrollBy({ top: innerHeight * 0.8, behavior: 'instant' });
    await sleep(200);
    for (const [k, v] of Object.entries(snapshot()))
      if (v.state !== 'unavailable' && (v.value || snap[k].state === 'unavailable')) snap[k] = v;
  }
  let photos = $$('[role="form"] img[alt^="Listing photo:"]').map(bestSrc);
  if (!photos.length) photos = $$('[role="region"][aria-label="Preview"] img').map(bestSrc);
  return { fields: Object.fromEntries(Object.entries(snap).map(([k, v]) => [k, v.value])), photos: [...new Set(photos.filter(Boolean))] };
}

// ---- dropdowns ----
function combo(label) {
  const want = color(label);
  const has = root => $$('span,div', root).some(n => color(n.textContent) === want);
  return $$('[role="combobox"]').find(el => visible(el) && enabled(el)
    && (color(el.getAttribute('aria-label')) === want || has(el) || (el.closest('label') && has(el.closest('label'))))) || null;
}
function choices(label) {
  const el = combo(label);
  if (!el) return [];
  const ids = norm(`${el.getAttribute('aria-controls') || ''} ${el.getAttribute('aria-owns') || ''}`).split(' ').filter(Boolean);
  const roots = ids.length ? ids.map(i => document.getElementById(i)).filter(visible) : $$('[role="listbox"],[role="menu"]').filter(visible);
  let items = [];
  for (const root of roots) {
    let o = $$('[role="option"],[role="menuitem"],[role="radio"],[role="button"]', root).filter(visible);
    if (!o.length) o = $$('span,div', root).filter(e => visible(e) && ![...e.children].some(c => norm(c.textContent) === norm(e.textContent)));
    items.push(...o);
  }
  if (!ids.length && !roots.length && el.getAttribute('aria-expanded') !== 'false') items = $$('[role="option"]').filter(visible);
  const seen = new Set();
  return items.map(e => ({ el: e, text: norm(textOf(e)) })).filter(c => c.text && enabled(c.el) && !seen.has(low(c.text)) && seen.add(low(c.text)));
}
function comboValue(label) {
  const el = combo(label);
  if (!el) return '';
  const input = el.matches('input') ? el : el.querySelector('input');
  if (input && norm(input.value)) return norm(input.value);
  const copy = el.cloneNode(true);
  $$('[role="option"],[role="listbox"],[role="menu"]', copy).forEach(n => n.remove());
  const v = norm(copy.textContent);
  for (const name of [label, label.replace('color', 'colour'), label.replace('colour', 'color')])
    if (low(v).startsWith(low(name))) return norm(v.slice(name.length));
  return v;
}
const METHODS = ['javascript', 'native', 'keyboard'];
async function openCombo(label) {
  let last;
  for (const method of METHODS) {
    if (choices(label).length) return;
    try {
      let el = await until(() => combo(label), T, `"${label}" was not found on the form.`);
      el.scrollIntoView({ block: 'center', behavior: 'instant' });
      if (el.getAttribute('aria-expanded') === 'true') {
        try { await until(() => choices(label).length, 5000); return; }
        catch { el.focus(); await native.press('Escape'); await sleep(300); el = combo(label) || el; }
      }
      if (method === 'javascript') el.click();
      else if (method === 'native') await native.click(el);
      else { el.focus(); await native.press(' '); }
      await until(() => choices(label).length, method === 'javascript' ? 8000 : MENU_T);
      return;
    } catch (e) { last = e; if (!combo(label)) break; }
  }
  throw new Error(`The "${label}" menu did not open. ${last?.message || ''}`);
}
async function selectCombo(label, desired, fallback, exactOnly = false) {
  const wanted = [desired];
  if (label === 'Body style' && low(desired) === 'saloon') wanted.push('Sedan');
  // Some countries' forms say Petrol instead of Gasoline: they are the same fuel.
  if (label === 'Fuel type' && low(desired) === 'gasoline') wanted.push('Petrol');
  if (label === 'Fuel type' && low(desired) === 'petrol') wanted.push('Gasoline');
  if (fallback && label !== 'Vehicle type') wanted.push(fallback);
  let last, offered = [];
  for (const candidate of wanted.filter(norm)) {
    if (low(comboValue(label)) === low(candidate)) return candidate;
    for (const method of METHODS) {
      try {
        await openCombo(label);
        const list = choices(label);
        offered = list.map(c => c.text);
        const hit = list.find(c => low(c.text) === low(candidate)) || (!exactOnly && list.find(c => low(c.text).startsWith(low(candidate))));
        if (!hit) break;
        hit.el.scrollIntoView({ block: 'nearest' });
        if (method === 'javascript') jsClick(hit.el);
        else if (method === 'native') await native.click(hit.el);
        else { hit.el.focus(); await native.press('Enter'); }
        await until(() => low(comboValue(label)) === low(hit.text), method === 'javascript' ? 6000 : MENU_T);
        return hit.text;
      } catch (e) { last = e; }
    }
  }
  throw new Error(`"${label}" could not be set to "${desired}". Choices: ${offered.slice(0, 25).join(', ') || 'none'}. ${last?.message || ''}`);
}
async function closeMenus() { if ($$('[role="listbox"],[role="menu"]').some(visible)) await native.press('Escape').catch(() => {}); }
async function fillColor(label, value, strict) {
  // Some accounts' forms have no color fields: then skip them and go on.
  if (!await until(() => combo(label), 5000).catch(() => null)) { log(`${label} skipped: this account's form has no ${label} field.`); return ''; }
  if (!value) throw new Error(`this account's form asks for it, but the listing has none. Add it on the Edit page.`);
  try { return await selectCombo(label, value, strict ? '' : 'Gray'); }
  catch (e) { await closeMenus(); if (strict) throw e; log(`${label} skipped: ${e.message}`); return ''; }
}

// ---- text inputs ----
function inputFor(...labels) {
  const want = labels.map(color);
  const all = $$('label').filter(l => $$('span', l).some(s => want.includes(color(s.textContent)))).flatMap(l => $$('input,textarea', l))
    .concat($$('input,textarea').filter(i => want.includes(color(i.getAttribute('aria-label')))));
  return all.find(i => visible(i) && enabled(i) && !i.readOnly) || null;
}
const number = v => {
  const m = norm(v).normalize('NFKC').match(/\d[\d, '.]*/);
  if (!m) return NaN;
  const b = m[0].replace(/[., ']+$/, '');
  return Number(/^\d{1,3}([, '])\d{3}(\1\d{3})*(\.\d+)?$/.test(b) ? b.replace(/[, ']/g, '') : b.replace(/[ ']/g, ''));
};
const same = (key, a, b) => {
  if (key === 'price' || key === 'mileage') return number(a) === number(b);
  if (key === 'description') { const n = v => norm(String(v ?? '').normalize('NFC').replace(/[​﻿]/g, '')); return n(a) === n(b); }
  if (key === 'vehicle_type' && low(a).startsWith('car') && low(b).startsWith('car')) return true;
  const fuel = v => (low(v) === 'petrol' ? 'gasoline' : low(v));
  if (key === 'fuel_type') return fuel(a) === fuel(b);
  return low(a) === low(b);
};
async function stays(check, ms) {
  for (const end = Date.now() + ms; ;) { if (!check()) return false; if (Date.now() >= end) return true; await sleep(80); }
}
async function fillInput(key, label, value, ...aliases) {
  const find = () => inputFor(label, ...aliases);
  await until(find, T, `"${label}" was not found on the form.`);
  const errors = [];
  for (const method of ['keyboard', 'setter', 'overwrite']) {
    try {
      const el = await until(find, 10000);
      el.scrollIntoView({ block: 'center', behavior: 'instant' });
      if (method === 'setter') setValue(el, value, 'insertReplacementText');
      else await replaceByKeyboard(el, value, method === 'keyboard');
      await sleep(100);
      if (await stays(() => { const e = find(); return e && same(key, e.value, value); }, 300)) return;
      errors.push(`${method}: shows "${find()?.value}"`);
    } catch (e) { errors.push(`${method}: ${e.message}`); }
  }
  throw new Error(`"${label}" did not keep "${value}". ${errors.join('; ')}`);
}
async function fillDescription(value) {
  if (!descriptionControl()) scrollTo(0, document.body.scrollHeight);
  const ready = () => { const c = descriptionControl(); return c && enabled(c) && !c.readOnly ? c : null; };
  const first = await until(ready, 20000, 'Description was not found on the form.');
  const rich = !first.matches('input,textarea');
  for (const method of rich ? ['keyboard', 'insertText', 'setter'] : ['setter', 'keyboard']) {
    try {
      const el = await until(ready, 20000);
      el.scrollIntoView({ block: 'center', behavior: 'instant' });
      if (method === 'setter') setValue(el, value, 'insertText');
      else if (method === 'keyboard') await replaceByKeyboard(el, value, true);
      else {
        el.focus();
        const r = document.createRange();
        r.selectNodeContents(el);
        getSelection().removeAllRanges();
        getSelection().addRange(r);
        document.execCommand('insertText', false, value);
        el.blur();
      }
      if (await stays(() => { const e = descriptionControl(); return e && same('description', e.matches('input,textarea') ? e.value : textOf(e), value); }, 600)) return;
    } catch { /* next method */ }
  }
  throw new Error('The description was not kept by Facebook.');
}
async function fillLocation(value) {
  const el = inputFor('Location');
  if (!el || norm(el.value) || !value) return;
  try {
    await typeOver(el, value.split(',')[0]);
    await clickSafely(await until(() => $$('[role="listbox"] [role="option"]').find(visible), 20000));
    await sleep(800);
  } catch (e) { log(`Location skipped: ${e.message}`); }
}
const cleanTitleBox = () => $$('input[type="checkbox"],[role="checkbox"]').find(e => low(e.getAttribute('aria-label')) === 'this vehicle has a clean title.')
  || $$('input[type="checkbox"]').find(e => low(e.closest('label')?.textContent).includes('this vehicle has a clean title'));
const checked = el => el.checked || el.getAttribute('aria-checked') === 'true';

// ---- posting ----
let files = [], parts = [];
function addFile(name, type, kind, chunk, last) {
  parts.push(Uint8Array.from(atob(chunk), c => c.charCodeAt(0)));
  if (last) { files.push({ kind, file: new File(parts, name, { type }) }); parts = []; }
}
function clearFiles() { files = []; parts = []; }
const fileInputs = () => $$('input[type="file"]').filter(i => !i.disabled);
const createReady = () => /\/marketplace\/create\/vehicle/i.test(location.href) && fileInputs().length > 0;
function setFiles(input, list) {
  const dt = new DataTransfer();
  list.forEach(f => dt.items.add(f));
  input.files = dt.files;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new Event('change', { bubbles: true }));
}
const button = label => $$('[role="button"],button').find(b => visible(b)
  && (b.getAttribute('aria-label') === label || norm(b.textContent) === label || $$('span', b).some(s => norm(s.textContent) === label))) || null;
/** Empty or invalid fields, for error messages and reports. */
function blockers() {
  const out = [];
  for (const el of $$('input:not([type="hidden"]):not([type="file"]),textarea,[role="combobox"]').filter(visible)) {
    const lab = el.closest('label');
    const name = norm(el.getAttribute('aria-label')) || (lab ? norm(textOf(lab).split('\n')[0]) : '') || el.tagName;
    const value = el.matches('input,textarea') ? norm(el.value) : norm(norm(textOf(el)).replace(name, ''));
    if (!value || el.getAttribute('aria-invalid') === 'true') out.push(name);
  }
  return [...out, ...$$('[role="alert"]').filter(visible).map(e => norm(textOf(e))).filter(Boolean)].slice(0, 30);
}

async function fillAndPublish(d, { strict }) {
  const step = async (name, fn) => { try { return await fn(); } catch (e) { throw new Error(`${name}: ${e.message}`); } };
  const photos = files.filter(f => f.kind === 'photo').map(f => f.file), clips = files.filter(f => f.kind === 'video').map(f => f.file);
  if (!photos.length) throw new Error('Photos: none could be loaded.');
  setFiles(await until(() => fileInputs().find(i => /image/.test(i.accept)) || fileInputs()[0], T, 'Photos: the upload box was not found.'), photos);
  for (const clip of clips.slice(0, 5)) {
    const input = fileInputs().find(i => /video|\.mp4|\.mov|\.webm/i.test(i.accept));
    if (!input) { log('Video skipped: this form has no video upload.'); break; }
    setFiles(input, [clip]);
    await until(() => !$$('[role="progressbar"]').some(visible), 30000).catch(() => {});
  }

  const entered = {};
  const type = await step('Vehicle type', () => selectCombo('Vehicle type', d.vehicle_type));
  const isCar = low(type).startsWith('car');
  entered.vehicle_type = d.vehicle_type;
  if (d.vin) await step('VIN', async () => {
    if (inputFor('VIN')) await fillInput('vin', 'VIN', d.vin);
    else if (combo('VIN')) await selectCombo('VIN', d.vin, '', true);
  });

  await step('Year', async () => {
    const el = await until(() => combo('Year'), T, 'not found on the form.');
    try {
      await clickSafely(el);
      await sleep(300);
      el.focus();
      await native.type(d.year);
      await native.press('Enter');
      await until(() => low(comboValue('Year')) === low(d.year), 4000);
    } catch { await selectCombo('Year', d.year, '', true); }
  });
  entered.year = d.year;

  await step('Make', async () => {
    const el = await until(() => combo('Make') || inputFor('Make'), T, 'not found on the form.');
    if (el.getAttribute('role') === 'combobox') {
      try {
        await clickSafely(el);
        await sleep(300);
        el.focus();
        await native.type(d.make);
        await native.press('Enter');
        await until(() => low(comboValue('Make')) === low(d.make), 3000);
        return;
      } catch { /* next method */ }
      try { await selectCombo('Make', d.make, '', true); return; }
      catch (e) { await closeMenus(); if (!inputFor('Make')) throw e; }
    }
    await fillInput('make', 'Make', d.make);
  });
  entered.make = d.make;
  await step('Model', () => fillInput('model', 'Model', d.model));
  entered.model = d.model;
  if (d.trim) {
    try { if (combo('Trim')) await selectCombo('Trim', d.trim, '', true); else if (inputFor('Trim')) await fillInput('trim', 'Trim', d.trim); }
    catch (e) { await closeMenus(); log(`Trim skipped: ${e.message}`); }
  }
  await step('Mileage', () => fillInput('mileage', 'Mileage', d.mileage, 'Odometer'));
  entered.mileage = d.mileage;
  await step('Price', () => fillInput('price', 'Price', d.price));
  entered.price = d.price;
  let bodyStyle = '';
  if (isCar) entered.body_style = bodyStyle = await step('Body style', () => selectCombo('Body style', d.body_style, strict ? '' : 'Other'));
  for (const [key, label] of [['exterior_color', 'Exterior color'], ['interior_color', 'Interior color']]) {
    const v = await step(label, () => fillColor(label, d[key], strict));
    if (v) entered[key] = v;
  }
  await fillLocation(d.location);

  const wantClean = !['no', 'false', '0'].includes(low(d.clean_title));
  if (!strict || d.clean_title) {
    const box = cleanTitleBox();
    if (box && checked(box) !== wantClean) { await clickSafely(box); await sleep(200); if (checked(box) !== wantClean) box.click(); }
  }
  let condition = '';
  try {
    if (d.vehicle_condition) condition = await selectCombo('Vehicle condition', d.vehicle_condition, strict ? '' : 'Very good');
    else if (combo('Vehicle condition')) {
      await openCombo('Vehicle condition');
      const list = choices('Vehicle condition').map(c => c.text);
      condition = await selectCombo('Vehicle condition', ['Very good', 'Excellent', 'Good', 'Used - like new', 'Like new', 'Fair', 'Used - good', 'Used - fair', 'New']
        .find(p => list.some(x => low(x) === low(p))) || list[0]);
    }
  } catch (e) {
    await closeMenus();
    if (strict && d.vehicle_condition) throw new Error(`Vehicle condition: ${e.message}`);
    log(`Vehicle condition skipped: ${e.message}`);
  }
  if (condition) entered.vehicle_condition = condition;
  for (const [key, label, fallback] of [['fuel_type', 'Fuel type', 'Other'], ['transmission', 'Transmission', 'Automatic transmission']]) {
    // Remember what was actually picked (Petrol, or the fallback), so the check before Next expects that.
    try { entered[key] = await selectCombo(label, d[key], strict ? '' : fallback); }
    catch (e) { await closeMenus(); if (strict) throw new Error(`${label}: ${e.message}`); log(`${label}: ${e.message}`); }
  }
  if (d.description) {
    try { await fillDescription(d.description); entered.description = d.description; } catch (e) { log(e.message); }
  }

  // Review the live form against what was asked for, refilling anything Facebook changed.
  const refill = async (key, value) => {
    const label = LABELS[key];
    if (key === 'description') return fillDescription(value);
    if (key === 'clean_title') { const b = cleanTitleBox(); if (b) await clickSafely(b); return; }
    if (['mileage', 'price', 'model'].includes(key)) return fillInput(key, label, value, ...(key === 'mileage' ? ['Odometer'] : []));
    if (combo(label)) return selectCombo(label, value);
    return fillInput(key, label, value);
  };
  const expected = { vehicle_type: d.vehicle_type, year: d.year, make: d.make, model: d.model, mileage: d.mileage, price: d.price,
    body_style: bodyStyle, vehicle_condition: condition, fuel_type: entered.fuel_type || '', transmission: entered.transmission || '', vin: d.vin,
    clean_title: !strict || d.clean_title ? (wantClean ? 'Yes' : 'No') : '', description: d.description };
  const verified = new Set();
  const review = async (stage, { later = false, deferDescription = false } = {}) => {
    const wrong = () => {
      const s = snapshot();
      return Object.entries(expected).filter(([key, value]) => {
        if (!norm(value)) return false;
        const f = s[key];
        if (f.state === 'unavailable')
          return !(['clean_title', 'vin'].includes(key) || (later && verified.has(key)) || (deferDescription && key === 'description'));
        const ok = f.value && same(key, f.value, value);
        if (ok) verified.add(key);
        return !ok;
      }).map(([key]) => key);
    };
    for (let attempt = 0; attempt < 2; attempt++) {
      await sleep(250);
      if (!wrong().length) return;
      for (const key of Object.keys(expected)) {
        if (!wrong().includes(key)) continue;
        log(`${stage}: fixing ${LABELS[key]}`, { shows: snapshot()[key].value.slice(0, 80) });
        try { await refill(key, expected[key]); } catch (e) { log(e.message); }
        await sleep(250);
      }
    }
    const left = wrong();
    if (left.length) {
      const s = snapshot();
      throw new Error(`${stage}: these fields could not be set: ` + left.map(k => `${LABELS[k]} (shows "${s[k].value.slice(0, 40)}")`).join(', '));
    }
  };
  const repair = async () => {
    for (const [key, value] of Object.entries(entered)) {
      if (snapshot()[key]?.state === 'empty') { try { await refill(key, value); } catch (e) { log(e.message); } }
    }
  };
  const ready = label => { const b = button(label); return b && enabled(b) ? b : null; };
  const waitButton = async (label, alternative) => {
    const find = () => ready(label) || (!button(label) && alternative && button(alternative) ? 'skip' : null);
    try { return await until(find, T); }
    catch {
      await repair();
      try { return await until(find, 30000); }
      catch { throw new Error(`${label}: the button is not available. Please check: ${blockers().join(', ') || 'nothing is marked as missing'}`); }
    }
  };

  await review('Before Next', { deferDescription: true });
  if (await waitButton('Next', 'Publish') !== 'skip') {
    await review('Before Next', { deferDescription: true });
    const next = ready('Next') || await waitButton('Next', 'Publish');
    if (next !== 'skip') await clickSafely(next);
    await sleep(500);
  }
  await until(() => button('Publish'), T, 'Publish: the button did not appear.');
  await review('Before Publish', { later: true });
  await waitButton('Publish');
  await review('Before Publish', { later: true });
  const publish = ready('Publish');
  if (!publish) throw new Error('Publish: the button changed before it could be clicked.');
  await send({ op: 'verifyAccount' });
  // Sub records "posted" the moment the click is sent, in case Facebook leaves this page at once.
  try { await native.click(publish, { publish: true }); }
  catch (e) {
    if (await send({ op: 'isPublished' })) return true;
    await send({ op: 'published' });
    publish.click();
  }
  await sleep(7000);
  return true;
}

globalThis.__sub = { scan, clickCard, inventoryState, openManage, setFilter, scrollInfo, scrollStep, scrollToY, opened, searchSelling, deleteOpened,
  readPublic, readEdit, snapshot, addFile, clearFiles, createReady, fillAndPublish, blockers, location: () => location.href };
})();
