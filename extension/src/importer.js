import { SELLING } from './config.js';
import * as db from './db.js';
import { sleep, norm, low, keyedCards, parseCard, sameVehicle, parseNumber } from './util.js';

const FILTER = { active: ['IN_STOCK', 'available'], sold: ['OUT_OF_STOCK', 'sold'] };

/** Opens the Selling page for this mode. Returns true when Facebook itself is filtering. */
async function prepare(work, mode, everything = false) {
  if (mode !== 'both' && !everything) {
    const [status, word] = FILTER[mode];
    const right = s => s.cards.every(c => mode === 'sold' ? c.status === 'sold' : c.status !== 'sold');
    const state = async () => { const s = await work.call('inventoryState'); return { ...s, cards: s.cards.map(parseCard) }; };
    try {
      await work.goto(`${SELLING}?state=LIVE&status[0]=${status}`);
      await work.until(async () => {
        const s = await state();
        if (s.broken) return true;   // the list walk waits and reloads
        return new URL(s.url).searchParams.get('status[0]') === status && (s.cards.length ? right(s) : s.empty && mode === 'active');
      }, mode === 'active' ? 90000 : 25000);
      return true;
    } catch (e) { work.check(); await db.log('import', `Filtered page not usable: ${e.message}`); }
    await work.goto(SELLING);
    if (await work.call('setFilter', word) && right(await state())) return true;
  }
  await work.goto(SELLING);
  await work.call('openManage');
  return false;
}
const keep = (mode, filtered) => c => mode === 'both' || filtered || (mode === 'sold' ? c.status === 'sold' : c.status !== 'sold');

export const FACEBOOK_DOWN = 'Facebook keeps showing "Sorry, something went wrong" instead of your listings.';
/** Shared scroll loop. visit(cards) returns true to rescan from a fresh page, false to keep scrolling, null to finish.
 *  reopen() loads the list again when Facebook shows its error page instead of the listings. */
async function walk(work, accept, visit, reopen) {
  let idle = 0, height = -1, y = -1, broken = 0;
  while (idle < 4) {
    work.check();
    if ((await work.call('inventoryState')).broken) {
      if (++broken > 4) throw new Error(FACEBOOK_DOWN);
      await db.log('import', `Facebook showed "Sorry, something went wrong"; waiting ${20 * broken} s, then loading the list again (try ${broken} of 4)`);
      await work.sleep(20000 * broken);
      await reopen();
      idle = 0; height = y = -1;
      continue;
    }
    const cards = keyedCards(await work.call('scan', true)).filter(accept);
    const again = await visit(cards);
    if (again === null) return;
    if (again) { idle = 0; height = y = -1; continue; }
    const s = await work.call('scrollStep');
    await work.sleep(1000);
    idle = s.height <= height && s.y <= y ? idle + 1 : 0;
    height = s.height; y = s.y;
  }
  await db.log('import', 'Reached the end of the list');
}

/** Quick look: what is listed, without opening anything. */
export async function scanCards({ work, progress }, { mode }) {
  const found = new Map();
  const look = (filtered, reopen) => walk(work, keep(mode, filtered), async cards => {
    for (const { index, ...c } of cards) {
      const old = found.get(c.key);
      if (!old) found.set(c.key, { ...c, status: c.status === 'sold' || mode === 'sold' ? 'sold' : 'active' });
      else if (!old.image && c.image) old.image = c.image;
    }
    progress(`Found ${found.size} listings...`);
    return false;
  }, reopen);
  let filtered = await prepare(work, mode);
  await look(filtered, async () => { filtered = await prepare(work, mode); });
  const first = found.size;
  // Facebook's own filter can leave listings out (pending ones, for example), so check the full list too.
  if (filtered) { await prepare(work, mode, true); await look(false, () => prepare(work, mode, true)); }
  await db.log('import', `Found ${found.size} (${first} in the first list)`);
  return [...found.values()];
}

export async function runImport({ work, progress, problem }, { mode, keys }, account) {
  const wanted = keys ? new Set(keys) : null, done = new Set(), ids = new Set();
  let saved = 0, failed = 0;
  const seen = new Map();
  let filtered = await prepare(work, mode), everything = false;
  const visit = async cards => {
    for (const c of cards) seen.set(c.key, c.status || 'no badge');
    if (wanted && [...wanted].every(k => done.has(k))) return null;
    const card = cards.find(c => !done.has(c.key) && (!wanted || wanted.has(c.key)));
    if (!card) return false;
    done.add(card.key);
    const { y } = await work.call('scrollInfo');
    progress(`${saved + failed + 1}${wanted ? ` of ${wanted.size}` : ''}: reading ${card.title}...`);
    try {
      if (await importOne(work, card, mode, account, ids)) saved++;
      else await db.log('import', `Same listing seen twice: ${card.title}`);
    } catch (e) {
      work.check();
      failed++;
      await problem(card.title, e);
    }
    filtered = await prepare(work, mode, everything);
    await work.call('scrollToY', y);
    await work.sleep(800);
    return true;
  };
  const reopen = async () => { filtered = await prepare(work, mode, everything); };
  try {
    await walk(work, c => keep(mode, filtered)(c), visit, reopen);
    // Facebook's own filter can leave listings out (pending ones, for example), so check the full list too.
    if (filtered && !(wanted && [...wanted].every(k => done.has(k)))) {
      everything = true;
      filtered = await prepare(work, mode, true);
      await walk(work, c => keep(mode, filtered)(c), visit, reopen);
    }
  } catch (e) {
    if (e.message !== FACEBOOK_DOWN) throw e;
    throw new Error(`${FACEBOOK_DOWN} ${saved} listing${saved === 1 ? ' was' : 's were'} imported before that. Wait 10 to 15 minutes, then import again. Listings you already have are updated, not doubled.`);
  }
  await db.log('import', `Saw ${seen.size} listings`, { cards: [...seen].map(([k, s]) => `${k} (${s})`) });
  const missing = wanted ? [...wanted].filter(k => !done.has(k)).length : 0;
  return `Imported ${saved} listing${saved === 1 ? '' : 's'}.` + (failed ? ` ${failed} could not be read.` : '')
    + (missing ? ` ${missing} selected listing(s) were not found on Facebook.` : '');
}

async function importOne(work, card, mode, account, ids) {
  await work.openCard(card.index);
  let info = null;
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    work.check();
    try { info = await work.call('opened'); if (info.id) break; } catch { work.check(); }
    await sleep(500);
  }
  const id = info?.id || card.fbId;
  if (!id) throw new Error('Facebook did not show which listing this is.');
  if (ids.has(id)) return false;
  ids.add(id);
  // The heading can only confirm the model the card showed; another vehicle's heading is ignored.
  const prefix = low(`${card.year} ${card.make} `);
  const heading = card.year && card.make && (info?.headings || []).find(h => low(h).startsWith(prefix));
  const headingModel = heading ? norm(heading.slice(prefix.length)) : '';
  const editHref = info?.editHref || `https://www.facebook.com/marketplace/edit/?listing_id=${id}`;
  const notes = [];

  let pub = { photos: [], videos: [], videoErrors: [], summary: {} };
  try {
    await work.goto(`https://www.facebook.com/marketplace/item/${id}/`);
    pub = await work.call('readPublic', id);
  } catch (e) { work.check(); notes.push(`Public page: ${e.message}`); }
  let edit = { fields: {}, photos: [] };
  try {
    await work.goto(editHref);
    edit = await work.call('readEdit');
  } catch (e) {
    work.check();
    notes.push('Facebook did not open the edit form, so some details may be missing.');
    if (!pub.photos.length) throw e;
  }
  const f = { ...edit.fields };
  for (const [k, v] of Object.entries(pub.summary)) if (!f[k]) f[k] = v;
  const model = [headingModel, card.model].find(m => m && low(m) === low(card.model)) || (/^\d+$/.test(f.model || '') ? '' : f.model) || f.model;
  const details = { ...f, year: f.year || card.year, make: f.make || card.make, model: model || '', price: f.price || card.price };
  details.title = norm([details.year, details.make, details.model].join(' '));

  const status = mode === 'both' ? (card.status === 'sold' ? 'sold' : 'active') : mode;
  const mine = (await db.all('listings')).filter(l => l.accountId === account.id);
  const old = mine.find(l => l.fbId === id)
    || mine.find(l => !l.fbId && l.awaitingId && sameVehicle(details, l.details) && parseNumber(l.details.price) === parseNumber(details.price));
  const listingId = old?.id || crypto.randomUUID();
  const photos = await download(work, listingId, pub.photos.length ? pub.photos : edit.photos, 'photo', notes);
  const videos = await download(work, listingId, pub.videos.slice(0, 5), 'video', notes);
  notes.push(...pub.videoErrors);
  if (!photos.length && !old?.photos?.length) notes.push('No photos could be saved.');
  // Facebook's own page wins over older data, but the user's edits and photo order are kept.
  const record = {
    ...(old || { id: listingId, uid: crypto.randomUUID(), edits: {}, posts: [] }),
    accountId: account.id, accountName: account.name, fbId: id, editUrl: editHref, awaitingId: false, status,
    details: { ...(old?.details || {}), ...Object.fromEntries(Object.entries(details).filter(([, v]) => norm(v))) },
    photos: photos.length ? photos : old?.photos || [], videos: videos.length ? videos : old?.videos || [],
    clicks: card.clicks ?? old?.clicks ?? null, listedDate: card.listedDate || old?.listedDate || '', notes, importedAt: Date.now(),
  };
  if (record.photoOrder && !record.photoOrder.some(p => record.photos.some(x => x.id === p))) delete record.photoOrder;
  await db.put('listings', record);
  return true;
}

const TYPES = { photo: ['image/jpeg', 'image/png', 'image/webp'], video: ['video/mp4', 'video/webm', 'video/quicktime'] };
async function download(work, listingId, urls, kind, notes) {
  const get = async url => {
    const host = new URL(url);
    if (host.protocol !== 'https:' || !host.hostname.endsWith('.fbcdn.net')) throw new Error('unexpected address');
    let last;
    for (let attempt = 0; attempt < 3; attempt++) {
      work.check();
      try {
        const r = await fetch(url, { signal: AbortSignal.timeout(kind === 'video' ? 300000 : 30000) });
        if (!r.ok) throw new Error(`error ${r.status}`);
        const blob = await r.blob();
        if (!TYPES[kind].includes(blob.type)) throw new Error('unsupported file');
        if (!blob.size || blob.size > 150 * 1024 * 1024) throw new Error('file too large');
        const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()))].slice(0, 12).map(b => b.toString(16).padStart(2, '0')).join('');
        await db.put('blobs', blob, `${listingId}/${hash}`);
        return { id: hash, type: blob.type, size: blob.size };
      } catch (e) { last = e; await sleep(800); }
    }
    throw last;
  };
  const out = new Array(urls.length);
  let next = 0, bad = 0;
  await Promise.all(Array.from({ length: kind === 'photo' ? 4 : 1 }, async () => {
    while (next < urls.length) { const i = next++; try { out[i] = await get(urls[i]); } catch { work.check(); bad++; } }
  }));
  if (bad) notes.push(`${bad} ${kind}${bad > 1 ? 's' : ''} could not be saved.`);
  const seen = new Set();
  return out.filter(x => x && !seen.has(x.id) && seen.add(x.id));
}
