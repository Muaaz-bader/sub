import * as db from './db.js';
import * as jobs from './jobs.js';
import { currentAccount } from './browser.js';
import { newer, latestRelease } from './update.js';

const UI = chrome.runtime.getURL('ui/');
const VERSION = chrome.runtime.getManifest().version;

// Sub lives in Chrome's side panel, next to whatever tab is open.
chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});

async function checkUpdate() {
  const { version: latest } = await latestRelease();
  const update = newer(latest, VERSION) ? latest : '';
  await chrome.storage.local.set({ update, updateCheckedAt: Date.now() });
  return update;
}
/** The Update file replaces this folder on disk; notice that and restart into the new version. */
async function reloadIfReplaced() {
  if (jobs.isBusy()) return;
  try {
    const m = await (await fetch(chrome.runtime.getURL('manifest.json'), { cache: 'no-store' })).json();
    if (newer(m.version, VERSION)) { await chrome.storage.local.set({ update: '' }); chrome.runtime.reload(); }
  } catch { /* files are being replaced right now */ }
}

const ready = jobs.recover().catch(e => db.log('start', e.message));
ready.then(() => jobs.tick());
chrome.alarms.create('tick', { periodInMinutes: 1 });
chrome.alarms.onAlarm.addListener(async () => {
  await ready;
  await reloadIfReplaced();
  const { updateCheckedAt = 0 } = await chrome.storage.local.get('updateCheckedAt');
  if (Date.now() - updateCheckedAt > 6 * 3600e3) checkUpdate().catch(() => {});
  jobs.tick();
});

const fromPage = {
  log: m => db.log('page', m.message, m.extra),
  input: m => jobs.work.input(m),
  verifyAccount: () => jobs.work.verifyAccount(),
  published: () => { jobs.work.published = true; },
  isPublished: () => jobs.work.published,
};
const fromApp = {
  account: currentAccount,
  addJob: m => jobs.addJob(m.job),
  restart: reloadIfReplaced,
  cancelJob: m => jobs.cancelJob(m.id),
  checkUpdate: async () => { await reloadIfReplaced(); return checkUpdate(); },
};
chrome.runtime.onMessage.addListener((m, sender, reply) => {
  let handler;
  if (m.from === 'page') { if (jobs.work && sender.tab?.id === jobs.work.tabId) handler = fromPage[m.op]; }
  else if (m.from === 'app' && sender.url?.startsWith(UI)) handler = fromApp[m.op];
  if (!handler) { if (m.from) reply({ error: 'Sub is not running a job.' }); return; }
  ready.then(() => handler(m)).then(value => reply({ value: value ?? null }), e => reply({ error: e.message || String(e) }));
  return true;
});
