import * as db from './db.js';
import * as jobs from './jobs.js';
import { currentAccount } from './browser.js';
import { UPDATE_REPO } from './config.js';
import * as care from './care.js';

const UI = chrome.runtime.getURL('ui/');
const VERSION = chrome.runtime.getManifest().version;

// Everything that goes wrong ends up in the report.
self.addEventListener('error', e => { db.log('error', `Background: ${e.message}`, { at: `${e.filename}:${e.lineno}` }); });
self.addEventListener('unhandledrejection', e => { db.log('error', `Background: ${e.reason?.message || e.reason}`, { stack: String(e.reason?.stack || '').slice(0, 800) }); });

// ---- where Sub shows: floating over the Facebook page, or in its own tab ----
const APP = UI + 'app.html';
const isFacebook = t => /^https:\/\/([\w-]+\.)*facebook\.com\//.test(t?.url || '');
const store = async (key, other) => (await chrome.storage.local.get(key))[key] ?? other;
/** Runs in the Facebook tab. The frame floats above the page, so Facebook keeps its full width. */
function frame(src, show) {
  const old = document.getElementById('sub-panel');
  old?.remove();
  if (show === 'toggle') show = !old;
  if (!show) return false;
  const f = document.createElement('iframe');
  f.id = 'sub-panel';
  f.title = 'Sub';
  f.src = src;
  f.style.cssText = 'all:initial;position:fixed;top:0;right:0;width:400px;max-width:100vw;height:100vh;border:0;z-index:2147483647;box-shadow:0 0 24px #0006;background:#fff';
  document.documentElement.append(f);
  return true;
}
async function draw(tabId, show) {
  const [r] = await chrome.scripting.executeScript({ target: { tabId }, func: frame, args: [APP + '?panel', show] });
  const rest = (await store('panels', [])).filter(i => i !== tabId);
  await chrome.storage.local.set({ panels: r.result ? [...rest, tabId] : rest });
}
async function openTab() {
  const [tab] = await chrome.tabs.query({ url: APP });
  if (tab) { await chrome.tabs.update(tab.id, { active: true }); await chrome.windows.update(tab.windowId, { focused: true }); }
  else await chrome.tabs.create({ url: APP });
}
async function openPanel() {
  const tab = (await chrome.tabs.query({ url: 'https://*.facebook.com/*' })).filter(t => t.id !== jobs.work?.tabId).sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0))[0];
  if (!tab) {
    const made = await chrome.tabs.create({ url: 'https://www.facebook.com/marketplace/you/selling' });
    await chrome.storage.local.set({ panels: [...await store('panels', []), made.id] });   // drawn once it loads
    return;
  }
  await chrome.tabs.update(tab.id, { active: true });
  await chrome.windows.update(tab.windowId, { focused: true });
  await draw(tab.id, true);
}
async function iconClicked(tab) {
  if (await store('openIn', 'panel') === 'tab') return openTab();
  if (isFacebook(tab) && tab.id !== jobs.work?.tabId) return draw(tab.id, 'toggle');
  return openPanel();
}
chrome.action.onClicked.addListener(tab => iconClicked(tab).catch(e => { db.log('open', e.message); openTab(); }));
chrome.notifications.onClicked.addListener(async () => ((await store('openIn', 'panel')) === 'tab' ? openTab() : openPanel()).catch(() => {}));
// Facebook reloads (for example when switching accounts) must not close Sub.
chrome.tabs.onUpdated.addListener(async (id, info, tab) => {
  if (info.status === 'complete' && isFacebook(tab) && (await store('panels', [])).includes(id)) draw(id, true).catch(() => {});
});
chrome.tabs.onRemoved.addListener(async id => {
  const panels = await store('panels', []);
  if (panels.includes(id)) await chrome.storage.local.set({ panels: panels.filter(i => i !== id) });
});
chrome.runtime.onInstalled.addListener(() => {});   // makes Chrome start this worker right after an update
chrome.runtime.onStartup.addListener(() => chrome.storage.local.set({ panels: [] }));
/** After an update Sub comes back where it was. */
async function reopen() {
  for (const id of await store('panels', [])) draw(id, true).catch(() => {});
  if (await store('reopenTab', false)) { await chrome.storage.local.remove('reopenTab'); await openTab(); }
}
/** Earlier versions could leave the price inside the model name. */
async function cleanModels() {
  if (await store('modelsCleaned', false)) return;
  const fix = o => { for (const k of ['model', 'title']) if (o?.[k]) o[k] = o[k].replace(/,\s*(?:[A-Z]{2,3}\s*)?[$£€]\s*\d.*$/, ''); };
  for (const l of await db.all('listings')) await db.update('listings', l.id, x => { fix(x.details); fix(x.edits); });
  await chrome.storage.local.set({ modelsCleaned: true });
}

const newer = (a, b) => { const [x, y] = [a, b].map(v => String(v).split('.').map(Number)); for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); return false; };
/** Only looks for a newer version. The Update now button installs it. */
async function checkUpdate() {
  await chrome.storage.local.set({ updateCheckedAt: Date.now() });   // also after a failure, so it never retries every minute
  // The "latest" link forwards to the newest version. Unlike GitHub's API it has no hourly limit.
  const r = await fetch(`https://github.com/${UPDATE_REPO}/releases/latest`, { cache: 'no-store' }).catch(() => null);
  const latest = r?.ok && (r.url.match(/\/releases\/tag\/v([\d.]+)$/) || [])[1];
  if (!latest) { await db.log('update', `Update check failed: ${r ? `${r.status} ${r.url}` : 'no internet'}`); throw new Error('Could not check for updates. Try again later.'); }
  const update = newer(latest, VERSION) ? latest : '';
  await chrome.storage.local.set({ update });
  await db.log('update', update ? `Sub ${update} is out (this is ${VERSION})` : `Up to date (${VERSION})`);
  return update;
}
/** The updater replaces this folder on disk; notice that and restart into the new version. */
async function reloadIfReplaced() {
  if (jobs.isBusy()) return;
  try {
    const m = await (await fetch(chrome.runtime.getURL('manifest.json'), { cache: 'no-store' })).json();
    if (newer(m.version, VERSION)) { await db.log('update', `New files on disk: restarting from ${VERSION} into ${m.version}`); await chrome.storage.local.set({ update: '', reopenTab: (await chrome.tabs.query({ url: APP })).length > 0 }); chrome.runtime.reload(); }
  } catch { /* files are being replaced right now */ }
}

async function started() {
  const { lastVersion, startLoggedAt = 0 } = await chrome.storage.local.get(['lastVersion', 'startLoggedAt']);
  // Chrome stops and restarts Sub's background every few minutes when idle; log a start only now and then.
  if (lastVersion === VERSION && Date.now() - startLoggedAt < 3600e3) return;
  await chrome.storage.local.set({ startLoggedAt: Date.now() });
  const p = await chrome.runtime.getPlatformInfo().catch(() => ({}));
  await db.log('start', `Sub ${VERSION} started`, { os: p.os, arch: p.arch, chrome: navigator.userAgent, from: lastVersion || 'new install' });
  if (lastVersion && lastVersion !== VERSION) await db.log('update', `Updated from ${lastVersion} to ${VERSION}`);
  if (lastVersion !== VERSION) await chrome.storage.local.set({ lastVersion: VERSION, updateClickedAt: 0 });
}
const ready = started().then(() => jobs.recover()).then(cleanModels).catch(e => db.log('start', `Start problem: ${e.message}`));
ready.then(reopen).catch(() => {});
ready.then(() => jobs.tick());
chrome.alarms.create('tick', { periodInMinutes: 1 });
chrome.alarms.onAlarm.addListener(async () => {
  await ready;
  await reloadIfReplaced();
  const { updateCheckedAt = 0 } = await chrome.storage.local.get('updateCheckedAt');
  if (Date.now() - updateCheckedAt > 6 * 3600e3) checkUpdate().catch(() => {});
  care.tick().catch(e => db.log('care', `Customer care problem: ${e.message}`));
  jobs.tick();
});

const fromPage = {
  log: m => db.log('page', m.message, m.extra),
  input: m => jobs.work.input(m),
  verifyAccount: () => jobs.work.verifyAccount(),
  published: () => { jobs.work.published = true; },
  isPublished: () => jobs.work.published,
};
const QUIET = new Set(['account', 'careSeen']);   // asked every few seconds
const fromApp = {
  account: currentAccount,
  addJob: m => jobs.addJob(m.job),
  closePanel: (m, sender) => draw(sender.tab.id, false),
  openIn: async (m, sender) => {
    const here = sender.tab;
    await chrome.storage.local.set({ openIn: m.where === 'tab' ? 'tab' : 'panel' });
    if (m.where === 'tab') { await openTab(); if (isFacebook(here)) await draw(here.id, false); }
    else { await openPanel(); if (here?.url?.startsWith(APP)) await chrome.tabs.remove(here.id); }
  },
  cancelJob: m => jobs.cancelJob(m.id),
  checkUpdate: async () => { await reloadIfReplaced(); return checkUpdate(); },
  careSend: m => care.send(m),
  careSeen: () => care.seen(),
  careCheck: () => care.tick(true),
};
chrome.runtime.onMessage.addListener((m, sender, reply) => {
  let handler;
  if (m.from === 'page') { if (jobs.work && sender.tab?.id === jobs.work.tabId) handler = fromPage[m.op]; }
  else if (m.from === 'app' && sender.url?.startsWith(UI)) handler = fromApp[m.op];
  if (!handler) { if (m.from) reply({ error: 'Sub is not running a job.' }); return; }
  if (m.from === 'app' && !QUIET.has(m.op)) db.log('app', `Asked: ${m.op}`, m.op === 'addJob' ? { job: { ...m.job, keys: m.job?.keys?.length } } : m.op === 'cancelJob' || m.op === 'openIn' ? { id: m.id, where: m.where } : undefined);
  ready.then(() => handler(m, sender)).then(value => reply({ value: value ?? null }), e => {
    db.log(m.from, `${m.op} failed: ${e.message || e}`);
    reply({ error: e.message || String(e) });
  });
  return true;
});
