// The job queue. One job item runs at a time; everything survives a Chrome restart.
import * as db from './db.js';
import { MISSED_AFTER_MS } from './config.js';
import { Work, Stopped, currentAccount } from './browser.js';
import { runImport, scanCards } from './importer.js';
import { postListing, deleteListing } from './actions.js';
import { titleOf } from './util.js';

export let work = null;          // the active work tab
let running = null;              // { id, stop }
let ticking = false;
const changed = () => chrome.runtime.sendMessage({ op: 'changed' }).catch(() => {});
export const isBusy = () => !!running;

const WAITING = ['waiting'];
const LABEL = { import: 'Import', scan: 'Find listings', post: 'Post', repost: 'Repost', delete: 'Delete' };

/** spec: { type, listingIds?, mode?, keys?, runAt?, delayMs? } */
export async function addJob(spec) {
  if (!LABEL[spec.type]) throw new Error('Unknown job.');
  const account = await currentAccount();
  if (!account) throw new Error('Log in to Facebook in this Chrome profile first.');
  const items = [];
  for (const id of spec.listingIds || []) {
    const l = await db.get('listings', id);
    if (!l) continue;
    if (spec.type !== 'post' && l.accountId !== account.id) throw new Error(`"${titleOf(l)}" belongs to ${l.accountName}. Open that account on Facebook first.`);
    if (spec.type === 'delete' && !['active', 'sold'].includes(l.status)) throw new Error(`"${titleOf(l)}" is not on Facebook, or needs importing again first.`);
    if (spec.type === 'repost' && l.awaitingId) throw new Error(`Import "${titleOf(l)}" again before reposting it.`);
    items.push({ listingId: id, title: titleOf(l), status: 'waiting', message: '' });
  }
  if (['post', 'repost', 'delete'].includes(spec.type)) {
    if (!items.length) throw new Error('Select at least one listing.');
    const busy = new Set((await db.all('jobs')).filter(j => j.type === spec.type && j.accountId === account.id)
      .flatMap(j => j.items).filter(i => ['waiting', 'running'].includes(i.status)).map(i => i.listingId));
    const twice = items.find(i => busy.has(i.listingId));
    if (twice) throw new Error(`"${twice.title}" is already in the queue.`);
  } else {
    items.push({ title: spec.type === 'scan' ? 'Find listings' : `Import ${spec.mode === 'both' ? 'active and sold' : spec.mode} listings`, status: 'waiting', message: '' });
  }
  const now = Date.now();
  const job = { id: crypto.randomUUID(), type: spec.type, accountId: account.id, accountName: account.name, mode: spec.mode || '', keys: spec.keys || null,
    delayMs: Math.max(0, Number(spec.delayMs) || 0), nextAt: Math.max(now, Number(spec.runAt) || 0), createdAt: now, status: 'waiting', items };
  await db.put('jobs', job);
  await db.log('jobs', `Added ${LABEL[job.type]} for ${items.length} item(s)`, { id: job.id, account: `...${account.id.slice(-4)}`, runAt: job.nextAt > now ? new Date(job.nextAt).toISOString() : 'now', delayMs: job.delayMs, mode: job.mode, keys: job.keys?.length });
  changed();
  tick();
  return job.id;
}

export async function cancelJob(id) {
  await db.update('jobs', id, j => {
    for (const i of j.items) if (i.status === 'waiting') { i.status = 'stopped'; i.message = 'Stopped.'; }
    if (running?.id !== id) j.status = 'finished';
  });
  if (running?.id === id) { running.stopped = true; await work?.stop(); }
  await db.log('jobs', `Stopped by the user: ${id}`);
  changed();
}

/** Chrome was closed or crashed mid-job: never repeat an item that may already have been posted. */
export async function recover() {
  for (const j of await db.all('jobs')) {
    if (j.status === 'finished') continue;
    await db.update('jobs', j.id, job => {
      for (const i of job.items) if (i.status === 'running') {
        i.status = 'check';
        i.message = 'Chrome closed while this was running. Check Facebook before trying again.';
      }
      settle(job);
    });
  }
  // A listing published just before a crash must not look un-posted.
  for (const l of await db.all('listings')) if (l.repostingFrom) await db.update('listings', l.id, x => {
    x.notes = ['Posted again, but Chrome closed before the old listing was deleted. Check Facebook.'];
    delete x.repostingFrom;
  });
}
const settle = job => { job.status = job.items.some(i => WAITING.includes(i.status)) ? 'waiting' : 'finished'; };

export async function tick() {
  if (ticking) return;
  ticking = true;
  const alive = setInterval(() => { chrome.runtime.getPlatformInfo(); chrome.storage.local.set({ lastTick: Date.now() }); }, 20000);
  try {
    const { lastTick = Date.now() } = await chrome.storage.local.get('lastTick');
    const now = Date.now();
    // Only jobs whose time passed while Chrome was closed or the PC slept count as missed.
    for (const j of await db.all('jobs')) if (j.status === 'waiting' && now - j.nextAt > MISSED_AFTER_MS && lastTick < j.nextAt) {
      await db.update('jobs', j.id, job => {
        for (const i of job.items) if (i.status === 'waiting') { i.status = 'missed'; i.message = 'Chrome was closed or the PC was asleep at the scheduled time.'; }
        settle(job);
      });
      notify('Scheduled job missed', `${LABEL[j.type]} did not run because Chrome was closed.`);
      await db.log('jobs', `Missed: ${LABEL[j.type]} was due ${new Date(j.nextAt).toISOString()} while Chrome was closed`);
    }
    await chrome.storage.local.set({ lastTick: now });
    for (;;) {
      const due = (await db.all('jobs')).filter(j => j.status === 'waiting' && j.nextAt <= Date.now()).sort((a, b) => a.nextAt - b.nextAt)[0];
      if (!due) break;
      await runItem(due);
    }
  } catch (e) { await db.log('jobs', `Queue error: ${e.message}`); }
  finally { clearInterval(alive); ticking = false; changed(); }
}

function notify(title, message) {
  chrome.notifications.create({ type: 'basic', iconUrl: chrome.runtime.getURL('icons/128.png'), title, message }).catch(() => {});
}

async function runItem(job) {
  const n = job.items.findIndex(i => i.status === 'waiting');
  if (n < 0) { await db.update('jobs', job.id, settle); return; }
  const item = job.items[n];
  running = { id: job.id };
  const set = (status, message) => db.update('jobs', job.id, j => { Object.assign(j.items[n], { status, message, at: Date.now() }); }).then(changed);
  await db.update('jobs', job.id, j => { j.status = 'running'; j.items[n].status = 'running'; j.items[n].message = 'Starting...'; });
  changed();
  const ctx = {
    progress: message => { set('running', message); db.log(job.type, `${item.title}: ${message}`); },
    problem: async (title, e) => {
      await db.update('jobs', job.id, j => { (j.problems ||= []).push(`${title}: ${e.message}`); });
      await failure(job.type, title, e);
    },
  };
  let published = false, deletedOld = false;
  try {
    const now = await currentAccount();
    if (!now) throw new Error('Facebook is not logged in in this Chrome profile.');
    if (now.id !== job.accountId) throw new Error(`This job is for ${job.accountName}, but ${now.name} is open on Facebook. Switch accounts and try again.`);
    ctx.work = work = await Work.open(job.accountId);
    if (running.stopped) { await work.stop(); throw new Stopped(); }
    await db.log(job.type, `Start: ${item.title}`);
    let message = 'Done.';
    if (job.type === 'import') message = await runImport(ctx, job, now);
    else if (job.type === 'scan') {
      const cards = await scanCards(ctx, job);
      await db.update('jobs', job.id, j => { j.result = cards; });
      message = `Found ${cards.length} listings.`;
    } else {
      const listing = await db.get('listings', item.listingId);
      if (!listing) throw new Error('This listing is no longer saved in Sub.');
      if (job.type !== 'post' && listing.accountId !== job.accountId) throw new Error('This listing belongs to another account.');
      if (job.type === 'delete') {
        await deleteListing(ctx, listing);
        await db.update('listings', listing.id, l => { l.status = 'deleted'; l.fbId = ''; l.deletedAt = Date.now(); });
        message = 'Deleted from Facebook. A copy is saved in Sub.';
      } else {
        const oldId = job.type === 'repost' ? listing.fbId : '';
        if (job.type === 'repost' && !oldId && listing.status !== 'deleted') throw new Error('Import this listing again before reposting it.');
        if (oldId) {
          // Repost deletes the old listing first, so Facebook never has two identical listings to tell apart.
          // If posting then fails, the listing is still saved in Sub and can be posted again.
          await set('running', 'Deleting the old listing...');
          await deleteListing(ctx, listing, oldId);
          deletedOld = true;
          await db.update('listings', listing.id, l => { l.status = 'deleted'; l.fbId = ''; l.deletedAt = Date.now(); });
          await db.log('repost', `Old listing deleted, posting again: ${item.title}`);
          await set('running', 'Old listing deleted. Posting again...');
        }
        try { await postListing(ctx, listing, { strict: job.type === 'repost' }); }
        finally {
          if (work.published) {
            published = true;
            await db.update('listings', listing.id, l => {
              l.posts = [...(l.posts || []), { accountId: job.accountId, name: job.accountName, at: Date.now() }];
              // The new post's Facebook ID is unknown until the next import.
              if (job.type === 'repost') Object.assign(l, { status: 'reposted', fbId: '', awaitingId: true });
              // A listing from a file now belongs to this account; the next import finds its Facebook ID.
              else if (l.status === 'notposted') Object.assign(l, { status: 'active', accountId: job.accountId, accountName: job.accountName, fbId: '', awaitingId: true });
            });
          }
        }
        message = oldId ? 'Reposted: the old listing was deleted, then posted again.' : 'Posted.';
      }
    }
    await set('done', message);
    await db.log(job.type, `Done: ${item.title}`);
  } catch (e) {
    const stopped = e instanceof Stopped || running.stopped;
    const halfway = 'The listing is saved in Sub: select it and click Post to put it back on Facebook.';
    if (published) await set('done', job.type === 'repost' ? 'Reposted.' : 'Posted.');
    else if (deletedOld) await set(stopped ? 'stopped' : 'failed', stopped ? `Stopped after the old listing was deleted. ${halfway}` : `The old listing was deleted, but posting again did not work: ${e.message} ${halfway}`);
    else await set(stopped ? 'stopped' : 'failed', stopped ? 'Stopped.' : e.message);
    if (stopped) await db.log(job.type, `Stopped: ${item.title}`);
    if (!stopped) await failure(job.type, item.title, e);
    if (!stopped && job.type !== 'scan' && !published) notify(`${LABEL[job.type]}: ${item.title}`, deletedOld ? 'The old listing was deleted, but posting again did not work. It is saved in Sub.' : e.message);
  } finally {
    await work?.close().catch(() => {});
    work = null;
    running = null;
    await db.update('jobs', job.id, j => { settle(j); if (j.status === 'waiting') j.nextAt = Date.now() + j.delayMs; });
    if (job.delayMs) chrome.alarms.create('next', { when: Date.now() + Math.max(30000, job.delayMs) });
    changed();
  }
}

/** Keeps the evidence for the error report. */
async function failure(area, title, e) {
  let page = {};
  if (work && !work.closed) {
    try { page = { url: (await work.call('location')).split('?')[0], blockers: await work.call('blockers') }; } catch { /* page gone */ }
    try {
      const shot = await work.screenshot();
      if (shot) {
        const { shots = [] } = await chrome.storage.local.get('shots');
        const key = `shot/${Date.now()}`;
        await db.put('blobs', shot, key);
        for (const old of [key, ...shots].slice(8)) await db.del('blobs', old);
        await chrome.storage.local.set({ shots: [key, ...shots].slice(0, 8) });
      }
    } catch { /* no screenshot */ }
  }
  await db.log(area, `FAILED: ${title}: ${e.message}`, page);
}
