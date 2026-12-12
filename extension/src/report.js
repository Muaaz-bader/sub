// The diagnostic report: everything needed to find a problem from one file. It never contains passwords or cookies.
import * as db from './db.js';
import { makeZip } from './zip.js';
import { problems, titleOf, orderedPhotos, effective } from './util.js';
import { currentAccount } from './browser.js';

const mask = id => (id ? `...${String(id).slice(-4)}` : '');

export async function buildReport({ shots: withShots = true } = {}) {
  const store = await chrome.storage.local.get(null);
  const files = [];
  if (withShots) for (const key of store.shots || []) {
    const blob = await db.get('blobs', key);
    if (blob) files.push({ name: `${key.replace('/', '-')}.jpg`, blob });
  }
  const [listings, jobs, logs] = await Promise.all([db.all('listings'), db.all('jobs'), db.all('logs')]);
  const account = await currentAccount().catch(e => ({ error: e.message }));
  const { care, shots, names, ...settings } = store;
  const body = {
    sub: chrome.runtime.getManifest().version,
    at: new Date().toISOString(),
    chrome: navigator.userAgent,
    platform: await chrome.runtime.getPlatformInfo().catch(() => null),
    language: navigator.language,
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    online: navigator.onLine,
    storage: await navigator.storage.estimate().then(s => ({ usedMB: Math.round(s.usage / 1e6), quotaMB: Math.round(s.quota / 1e6) })).catch(() => null),
    account: account ? (account.error ? account : { id: mask(account.id), name: account.name }) : 'not logged in',
    customerCare: care ? { code: care.code, messages: (care.messages || []).map(({ text, replies, ...m }) => ({ ...m, replies: (replies || []).length })) } : null,
    settings: { ...settings, shots: (shots || []).length, accountsSeen: Object.keys(names || {}).length },
    counts: { listings: listings.length, jobs: jobs.length, logs: logs.length },
    listings: listings.map(l => ({ id: l.id, title: titleOf(l), price: effective(l).price, status: l.status, account: mask(l.accountId), fbId: l.fbId, awaitingId: !!l.awaitingId,
      photos: orderedPhotos(l).length, savedPhotos: (l.photos || []).length, videos: (l.videos || []).length, missing: problems(l), notes: l.notes || [],
      edited: Object.keys(l.edits || {}), posts: (l.posts || []).map(p => ({ account: mask(p.accountId), at: p.at })), importedAt: l.importedAt, deletedAt: l.deletedAt })),
    jobs: jobs.sort((a, b) => a.createdAt - b.createdAt).slice(-100).map(({ result, keys, accountId, accountName, ...j }) => ({ ...j, account: mask(accountId), found: result?.length })),
    logs,
  };
  return makeZip([{ name: 'report.json', blob: new Blob([JSON.stringify(body, null, 1)], { type: 'application/json' }) }, ...files]);
}
