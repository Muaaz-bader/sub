// Posting and deleting one listing.
import { CREATE, SELLING } from './config.js';
import * as db from './db.js';
import { norm, postData, orderedPhotos, problems, keyedCards, sameVehicle, parseNumber, effective } from './util.js';

async function base64(blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
async function sendFiles(work, listing) {
  await work.call('clearFiles');
  const EXT = { 'image/png': 'png', 'image/webp': 'webp', 'video/mp4': 'mp4', 'video/webm': 'webm', 'video/quicktime': 'mov' };
  const media = [...orderedPhotos(listing).slice(0, 20).map(m => ['photo', m]), ...(listing.videos || []).slice(0, 5).map(m => ['video', m])];
  let n = 0;
  for (const [kind, m] of media) {
    const blob = await db.get('blobs', `${listing.id}/${m.id}`);
    if (!blob) { if (kind === 'photo') throw new Error('A saved photo is missing. Import this listing again.'); continue; }
    const size = 3 * 1024 * 1024;
    for (let at = 0; at < blob.size; at += size)
      await work.call('addFile', `${kind}-${++n}.${EXT[m.type] || 'jpg'}`, m.type, kind, await base64(blob.slice(at, at + size)), at + size >= blob.size);
  }
}

/** Resolves once Publish has been clicked. */
export async function postListing({ work, progress }, listing, { strict }) {
  const missing = problems(listing);
  if (missing.length) throw new Error(`Please fill in first: ${missing.join(', ')}.`);
  progress('Opening the Facebook form...');
  let open = false;
  for (let attempt = 0; attempt < 2 && !open; attempt++) {
    await work.goto(CREATE);
    try { await work.until(() => work.call('createReady'), 60000); open = true; }
    catch (e) { work.check(); await db.log('post', `Form not ready: ${e.message}`); }
  }
  if (!open) throw new Error('Facebook did not open the vehicle listing form.');
  progress('Adding photos and details...');
  await sendFiles(work, listing);
  work.published = false;
  try {
    await work.call('fillAndPublish', postData(listing), { strict });
  } catch (e) {
    // The page may navigate right after Publish; the click is what counts.
    if (!work.published) throw e;
  }
}

/** Deletes exactly listing.fbId, following the app's search first, Manage Listings second. */
export async function deleteListing({ work, progress }, listing, fbId = listing.fbId) {
  if (!fbId) throw new Error('Sub does not know this listing’s Facebook ID. Import it again, then delete it.');
  const d = { ...effective(listing), ...listing.details };   // what Facebook shows, not unposted edits
  const query = norm([d.year, d.make, d.model].join(' '));
  let seen = 0, broken = 0;
  await db.log('delete', `Looking for ${query} ${d.price || ''}, Facebook ID ${fbId}`);
  for (const method of ['search', 'manage']) {
    const openList = async () => {
      await work.goto(SELLING);
      if (method === 'search') await work.call('searchSelling', query);
      else await work.call('openManage', 45000);
    };
    const tried = new Set();
    try {
      for (let attempt = 0; attempt < 8; attempt++) {
        progress(method === 'search' ? 'Searching for the old listing...' : 'Looking through your listings...');
        await openList();
        let card;
        try { card = await findCard(work, d, tried, method === 'search' ? 30000 : 120000, method === 'manage'); }
        catch (e) {
          if (e.message !== FACEBOOK_BROKE || ++broken > 3) throw e;
          await db.log('delete', `Facebook showed "Sorry, something went wrong"; waiting ${20 * broken} s, then trying again`);
          await work.sleep(20000 * broken);
          attempt--;
          continue;
        }
        if (!card) { await db.log('delete', `${method}: no more cards like ${query} (${tried.size} opened)`); break; }
        tried.add(card.key);
        seen++;
        await work.openCard(card.index);
        let id = '';
        const end = Date.now() + 25000;
        while (!id && Date.now() < end) { await work.sleep(500); try { id = (await work.call('opened')).id; } catch { work.check(); } }
        await db.log('delete', `${method}: opened ${card.title} ${card.price}, Facebook ID ${id || 'not shown'}${id === fbId ? ' (the right one)' : ', not the right one'}`, { key: card.key });
        if (id !== fbId) continue;
        progress('Deleting...');
        work.deleteStarted = true;
        await work.call('deleteOpened', fbId);
        return;
      }
    } catch (e) {
      work.check();
      if (work.deleteStarted || method === 'manage') throw e;
      await db.log('delete', `Search did not work: ${e.message}`);
    }
  }
  throw new Error(seen ? 'Similar listings were found, but none with the right Facebook ID. Nothing was deleted.' : 'This listing was not found on Facebook.');
}

const FACEBOOK_BROKE = 'Facebook keeps showing "Sorry, something went wrong" instead of your listings. Nothing was deleted. Try again in 10 to 15 minutes.';
async function findCard(work, vehicle, tried, timeout, scroll) {
  const end = Date.now() + timeout;
  const price = parseNumber(vehicle.price);
  const rank = c => (price !== null && parseNumber(c.price) === price ? 0 : 1);
  let idle = 0, height = -1;
  while (Date.now() < end && idle < 6) {
    const state = await work.call('inventoryState');
    if (state.broken) throw new Error(FACEBOOK_BROKE);
    const raw = await work.call('scan', false);
    const hits = keyedCards(raw).filter(c => sameVehicle(vehicle, c) && !tried.has(c.key)).sort((a, b) => rank(a) - rank(b));
    if (hits.length) return hits[0];
    if (!scroll && state.empty) return null;
    if (scroll) { const s = await work.call('scrollStep'); idle = s.height <= height ? idle + 1 : 0; height = s.height; }
    await work.sleep(1000);
    if (tried.size && !scroll && ++idle >= 6) return null;
  }
  return null;
}
