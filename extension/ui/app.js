import * as db from '../src/db.js';
import { FIELDS, effective, orderedPhotos, problems, titleOf, low, norm } from '../src/util.js';
import { makeZip, readZip } from '../src/zip.js';
import { buildReport } from '../src/report.js';
import { SETUP_URL, SUPPORT_URL } from '../src/config.js';

const PANEL = location.search === '?panel';   // floating over Facebook
const VERSION = chrome.runtime.getManifest().version;
const S = { tab: 'listings', listings: [], jobs: [], account: null, update: '', selected: new Set(), q: '', owner: '', status: '', mode: 'active', pick: new Set(), scanJob: '',
  care: null, careText: '', carePics: [] };

// Everything the user does and sees goes into the log, so one report shows where a problem is.
const log = (message, extra) => db.log('ui', message, extra);
addEventListener('error', e => log(`Page error: ${e.message}`, { at: `${e.filename}:${e.lineno}` }));
addEventListener('unhandledrejection', e => log(`Page error: ${e.reason?.message || e.reason}`, { stack: String(e.reason?.stack || '').slice(0, 800) }));
addEventListener('click', e => {
  const b = e.target.closest?.('button, a, input[type=checkbox], input[type=radio]');
  if (b) log(`Click: ${(b.getAttribute('aria-label') || b.textContent || b.closest('label')?.textContent || b.type).trim().slice(0, 80)}`, { tab: S.tab, panel: PANEL });
}, true);

/** Builds elements. Text is always set as text, so listing data can never run as code. */
function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k in el && k !== 'list') el[k] = v;
    else if (v !== false && v != null) el.setAttribute(k, v);
  }
  el.append(...kids.flat(9).filter(k => k || k === 0));
  return el;
}
const btn = (text, onclick, cls = '', props = {}) => h('button', { type: 'button', class: cls, onclick, ...props }, text);
function toast(text) {
  document.getElementById('toast')?.remove();
  log(`Shown: ${text}`);
  const t = h('div', { id: 'toast', role: 'status' }, text);
  document.body.append(t);
  setTimeout(() => t.remove(), Math.max(4000, text.length * 70));
}
const guard = fn => async (...a) => { try { return await fn(...a); } catch (e) { toast(e.message || String(e)); } };
async function ask(op, data = {}) {
  const r = await chrome.runtime.sendMessage({ from: 'app', op, ...data });
  if (!r) throw new Error('Sub is restarting. Please try again.');
  if (r.error) throw new Error(r.error);
  return r.value;
}
/** A yes/no question inside the panel. */
const sure = (text, yes) => new Promise(ok => {
  const d = dialog(false, close => h('div', { class: 'stack' }, h('p', {}, text),
    h('div', { class: 'row' }, h('span', { class: 'grow' }), btn('Cancel', close), btn(yes, () => { ok(true); close(); }, 'primary'))));
  d.addEventListener('close', () => ok(false));
});
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const when = t => new Date(t).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });

const urls = new Map();
function photo(img, key) {
  if (urls.has(key)) { img.src = urls.get(key); return img; }
  db.get('blobs', key).then(b => { if (b) { const u = URL.createObjectURL(b); urls.set(key, u); img.src = u; } }).catch(() => {});
  return img;
}
function save(blob, name) {
  const u = URL.createObjectURL(blob);
  h('a', { href: u, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(u), 60000);
}

// ---- layout ----
const STATUS = { active: 'Active', sold: 'Sold', deleted: 'Deleted, copy saved', reposted: 'Reposted', running: 'Running', waiting: 'Waiting', done: 'Done',
  failed: 'Failed', stopped: 'Stopped', check: 'Needs checking', missed: 'Missed' };
const DOING = { import: 'Importing', scan: 'Finding listings', post: 'Posting', repost: 'Reposting', delete: 'Deleting' };
const TYPE = { import: 'Import', scan: 'Find listings', post: 'Post', repost: 'Repost', delete: 'Delete' };
const tag = s => h('span', { class: `tag ${s}` }, STATUS[s] || s);

/** Small loading box. Kept outside render() so its spinner never restarts. */
function busy(job, item) {
  let el = document.getElementById('busy');
  if (!job) { el?.remove(); return; }
  if (!el) {
    el = h('div', { id: 'busy', role: 'status' },
      h('span', { class: 'spin', innerHTML: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke-width="3" aria-hidden="true"><circle cx="12" cy="12" r="10" stroke="currentColor" opacity=".3"/><path d="M12 2a10 10 0 0 1 10 10" stroke="currentColor"/></svg>' }),
      h('div', { class: 'grow' }, h('b', {}), h('div', { class: 'msg' })),
      btn('Stop', guard(() => ask('cancelJob', { id: el.dataset.job }))));
    document.body.append(el);
  }
  el.dataset.job = job.id;
  el.querySelector('b').textContent = DOING[job.type] + (item?.listingId ? ` ${item.title}` : '');
  el.querySelector('.msg').textContent = item?.message || 'Working...';
}

function render() {
  const keepFocus = document.activeElement?.id, caret = document.activeElement?.selectionStart, top = document.querySelector('main')?.scrollTop || 0;
  const tab = (id, text) => h('button', { type: 'button', class: S.tab === id ? 'on' : '', 'aria-current': S.tab === id ? 'page' : null, onclick: () => {
    S.tab = id; render(); document.querySelector('main').scrollTop = 0;
    if (id === 'help' && SUPPORT_URL) { ask('careCheck').catch(() => {}); if (S.care?.unread) ask('careSeen').catch(() => {}); }
  } }, text);
  const live = S.jobs.find(j => j.status === 'running');
  const item = live?.items.find(i => i.status === 'running');
  const root = document.getElementById('app');
  root.replaceChildren(
    h('header', {},
      h('div', { class: 'bar' }, h('img', { src: '../icons/128.png', alt: '' }), h('b', {}, 'Sub'),
        h('div', { class: 'who' }, S.account ? S.account.name : 'Not logged in to Facebook'),
        btn(PANEL ? 'Open in tab' : 'Open in sidebar', guard(() => ask('openIn', { where: PANEL ? 'tab' : 'panel' }))),
        PANEL && btn('×', guard(() => ask('closePanel')), 'x', { 'aria-label': 'Close Sub', title: 'Close' })),
      h('nav', {}, tab('listings', 'Listings'), tab('import', 'Import'), tab('activity', 'Activity'), tab('help', S.care?.unread ? `Help (${S.care.unread})` : 'Help'))),
    h('main', {},
      S.update && h('div', { class: 'strip' }, h('div', { class: 'row' }, h('b', { class: 'grow' }, `Sub ${S.update} is ready`), btn('Update now', runUpdate, 'primary')), updateHelp()),
      ({ listings, import: importTab, activity, help })[S.tab]()));
  busy(live, item);
  if (keepFocus) { const f = document.getElementById(keepFocus); f?.focus(); try { f?.setSelectionRange(caret, caret); } catch { /* not text */ } }
  root.querySelector('main').scrollTop = top;
}

// ---- update ----
// Setup registers sub-update: for this Windows user. It only starts the installed updater; the link carries nothing else.
// The updater downloads the newest Setup and runs it, so the updater is renewed by every update.
// If the button ever does nothing, downloading Setup again repairs everything.
const runUpdate = () => { chrome.storage.local.set({ updateClickedAt: Date.now() }); location.href = 'sub-update:run'; };
const getSetup = () => { log('Downloading Setup'); chrome.tabs.create({ url: SETUP_URL }); };
const updateHelp = () => h('p', { class: 'soft' }, 'Click Update now, then Open when Chrome asks. Sub restarts by itself in about a minute. ',
  h('span', { class: S.updateStuck ? 'warntext' : '' }, 'If nothing happens, '), btn('download Setup', getSetup, 'link'), ', extract it and open Setup.');

// ---- listings ----
const shown = () => S.listings.filter(l => (!S.owner || l.accountId === S.owner) && (!S.status || l.status === S.status)
  && (!S.q || low(`${titleOf(l)} ${effective(l).price}`).includes(low(S.q)))).sort((a, b) => (b.importedAt || 0) - (a.importedAt || 0));

function listings() {
  if (!S.listings.length) return h('div', { class: 'empty panel' }, h('h2', {}, 'No listings yet'),
    h('p', { class: 'soft' }, 'Import them from Facebook, or open a file from another PC.'),
    h('div', { class: 'row' }, btn('Import from Facebook', () => { S.tab = 'import'; render(); }, 'primary'), btn('Open a Sub file', openFile)));
  const list = shown(), chosen = S.listings.filter(l => S.selected.has(l.id));
  const owners = new Map(S.listings.map(l => [l.accountId, l.accountName]));
  const mine = chosen.length && chosen.every(l => l.accountId === S.account?.id);
  const onFb = chosen.every(l => l.fbId);
  const pickAll = list.length && list.every(l => S.selected.has(l.id));
  const hint = !chosen.length ? '' : !S.account ? 'Log in to Facebook to post.' : !mine ? `Delete and Repost only work for listings of ${S.account.name}.`
    : !onFb && chosen.some(l => l.awaitingId) ? 'Import reposted listings again before deleting or reposting them.' : '';
  const select = (id, label, value, options) => h('select', { id, 'aria-label': label, onchange: e => { S[value] = e.target.value; render(); } },
    options.map(([v, t]) => h('option', { value: v, selected: S[value] === v }, t)));
  return [
    h('div', { class: 'tools' },
      h('input', { id: 'q', type: 'search', placeholder: 'Search', 'aria-label': 'Search listings', value: S.q, oninput: e => { S.q = e.target.value; render(); } }),
      owners.size > 1 && select('owner', 'Account', 'owner', [['', 'All accounts'], ...owners]),
      select('status', 'Status', 'status', [['', 'All statuses'], ...['active', 'sold', 'deleted', 'reposted'].map(s => [s, STATUS[s]])])),
    h('div', { class: 'row pad' },
      h('label', { class: 'opt grow' }, h('input', { type: 'checkbox', checked: !!pickAll, onchange: () => { for (const l of list) pickAll ? S.selected.delete(l.id) : S.selected.add(l.id); render(); } }), `Select all ${list.length}`),
      chosen.length ? h('span', { class: 'soft' }, `${chosen.length} selected`) : ''),
    list.length ? h('div', { class: 'grid' }, list.map(card)) : h('p', { class: 'soft pad' }, 'No listings match.'),
    chosen.length > 0 && h('div', { class: 'actions' }, hint && h('div', { class: 'soft' }, hint),
      btn(S.account ? `Post to ${S.account.name}` : 'Post', () => jobDialog('post', chosen), 'primary', { disabled: !chosen.length || !S.account }),
      h('div', { class: 'row' }, btn('Repost', () => jobDialog('repost', chosen), '', { disabled: !mine || chosen.some(l => l.awaitingId) }),
      btn('Delete', () => jobDialog('delete', chosen), 'danger', { disabled: !mine || !onFb }),
      btn('Export', () => exportDialog(chosen), '', { disabled: !chosen.length }),
      btn('Remove from Sub', guard(() => removeLocal(chosen)), '', { disabled: !chosen.length }))),
  ];
}
function card(l) {
  const d = effective(l), first = orderedPhotos(l)[0], missing = problems(l), on = S.selected.has(l.id);
  const toggle = () => { on ? S.selected.delete(l.id) : S.selected.add(l.id); render(); };
  return h('div', { class: `item${on ? ' on' : ''}` },
    h('input', { class: 'tick', type: 'checkbox', checked: on, 'aria-label': `Select ${titleOf(l)}`, onchange: toggle }),
    first ? photo(h('img', { class: 'pic', alt: '', onclick: toggle }), `${l.id}/${first.id}`) : h('div', { class: 'pic', onclick: toggle }),
    h('div', { class: 'body' }, h('b', {}, titleOf(l)), h('div', { class: 'line' }, h('span', {}, d.price || 'No price'), tag(l.status)),
      h('div', { class: 'soft' }, `${l.accountName}, ${plural(orderedPhotos(l).length, 'photo')}${l.videos?.length ? `, ${plural(l.videos.length, 'video')}` : ''}`),
      l.posts?.length ? h('div', { class: 'soft' }, `Posted to ${[...new Set(l.posts.map(p => p.name))].join(', ')}`) : '',
      missing.length ? h('div', { class: 'warntext' }, `Missing: ${missing.join(', ')}`) : '',
      (l.notes || []).map(n => h('div', { class: 'warntext' }, n))),
    h('footer', {}, btn('Edit', () => editDialog(l.id))));
}
async function removeLocal(list) {
  if (!await sure(`Remove ${plural(list.length, 'listing')} from Sub? This deletes the saved details and photos on this PC. It does not change Facebook.`, 'Remove')) return;
  for (const l of list) { await db.removeListing(l.id); S.selected.delete(l.id); }
  await load();
}

// ---- dialogs ----
function dialog(wide, build) {
  const d = h('dialog', { class: wide ? 'wide' : '', onclose: () => d.remove() });
  d.append(build(() => d.close()));
  document.body.append(d);
  d.showModal();
  return d;
}
/** "Now or later" controls, shared by every job. read() gives { runAt, delayMs }. */
function timing(withDelay) {
  const later = h('input', { type: 'radio', name: 'when' }), now = h('input', { type: 'radio', name: 'when', checked: true });
  const soon = new Date(Date.now() + 3600e3 - new Date().getTimezoneOffset() * 60e3).toISOString().slice(0, 16);
  const at = h('input', { type: 'datetime-local', value: soon, 'aria-label': 'Date and time', onfocus: () => { later.checked = true; } });
  const gap = h('input', { type: 'radio', name: 'gap' }), nogap = h('input', { type: 'radio', name: 'gap', checked: true });
  const n = h('input', { type: 'number', min: 1, max: 1000, value: 10, style: 'width:90px', 'aria-label': 'Delay', onfocus: () => { gap.checked = true; } });
  const unit = h('select', { 'aria-label': 'Delay unit', onfocus: () => { gap.checked = true; } }, h('option', { value: 60e3 }, 'minutes'), h('option', { value: 3600e3 }, 'hours'));
  return { view: [
    h('h3', {}, 'When'), h('label', { class: 'opt' }, now, 'Now'), h('label', { class: 'opt' }, later, 'Later', at),
    h('p', { class: 'soft' }, 'For later, keep Chrome open, the PC awake and this same Facebook account logged in.'),
    withDelay ? [h('h3', {}, 'Between listings'), h('label', { class: 'opt' }, nogap, 'No delay, one after another'), h('label', { class: 'opt' }, gap, 'Wait', n, unit)] : ''],
  read() {
    const out = {};
    if (later.checked) {
      out.runAt = new Date(at.value).getTime();
      if (!(out.runAt > Date.now())) throw new Error('Choose a time in the future.');
    }
    if (withDelay && gap.checked) {
      if (!(Number(n.value) >= 1)) throw new Error('Enter a delay of at least 1.');
      out.delayMs = Number(n.value) * Number(unit.value);
    }
    return out;
  } };
}
function jobDialog(type, list) {
  const t = timing(list.length > 1), n = plural(list.length, 'listing');
  const bad = type === 'delete' ? [] : list.filter(l => problems(l).length);
  const again = type === 'post' ? list.filter(l => (l.posts || []).some(p => p.accountId === S.account?.id) || (l.accountId === S.account?.id && l.status === 'active')) : [];
  const text = { post: `Post ${n} to ${S.account?.name}`, repost: `Repost ${n}`, delete: `Delete ${n} from Facebook` }[type];
  const about = { post: '', repost: 'Each old listing is deleted from Facebook first, then posted again. If posting fails, the listing stays saved in Sub, so you can post it again.', delete: 'This removes them from Facebook. A copy stays saved in Sub.' }[type];
  dialog(false, close => h('div', { class: 'stack' }, h('h2', {}, text), about && h('p', {}, about),
    again.length ? h('p', { class: 'warntext' }, `${plural(again.length, 'listing')} may already be on this account, so this could create duplicates.`) : '',
    bad.length ? h('p', { class: 'badtext' }, `Edit these first, because details are missing: ${bad.map(titleOf).join(', ')}.`) : '',
    type !== 'delete' && t.view,   // deleting always starts right away
    h('div', { class: 'row' }, h('span', { class: 'grow' }), btn('Cancel', close),
      btn(type === 'delete' ? 'Delete from Facebook' : type === 'post' ? 'Post' : 'Repost', guard(async () => {
        await ask('addJob', { job: { type, listingIds: list.map(l => l.id), ...(type === 'delete' ? {} : t.read()) } });
        close();
        S.selected.clear();
        S.tab = 'activity';
        await load();
      }), 'primary', { disabled: bad.length > 0 }))));
}

const OPTIONS = {
  vehicle_type: ['Car/Truck', 'Motorcycle', 'Power sport', 'Motorhome/caravan', 'Trailer', 'Boat', 'Commercial/Industrial', 'Other'],
  body_style: ['Coupe', 'Truck', 'Sedan', 'Hatchback', 'SUV', 'Convertible', 'Wagon', 'Minivan', 'Small Car', 'Other'],
  color: ['Black', 'Blue', 'Brown', 'Gold', 'Green', 'Gray', 'Pink', 'Purple', 'Red', 'Silver', 'Orange', 'White', 'Yellow', 'Charcoal', 'Off white', 'Tan', 'Beige', 'Burgundy', 'Turquoise'],
  vehicle_condition: ['Excellent', 'Very good', 'Good', 'Fair', 'Poor'],
  fuel_type: ['Diesel', 'Electric', 'Gasoline', 'Flex', 'Hybrid', 'Petrol', 'Plug-in hybrid', 'Other'],
  transmission: ['Automatic transmission', 'Manual transmission'], clean_title: ['Yes', 'No'],
};
function editDialog(id) {
  const l = S.listings.find(x => x.id === id), d = effective(l), missing = problems(l), inputs = {};
  const all = new Map((l.photos || []).map(p => [p.id, p]));
  let order = orderedPhotos(l).map(p => p.id);
  const gallery = h('div', { class: 'photos' });
  let drag = -1;
  const move = (from, to) => { if (to < 0 || to >= order.length) return; order.splice(to, 0, order.splice(from, 1)[0]); draw(); };
  function draw() {
    gallery.replaceChildren(...order.map((pid, i) => {
      const el = h('div', { class: 'ph', draggable: true, ondragstart: () => { drag = i; }, ondragover: e => { e.preventDefault(); el.classList.add('over'); },
        ondragleave: () => el.classList.remove('over'), ondrop: e => { e.preventDefault(); if (drag >= 0 && drag !== i) move(drag, i); drag = -1; } },
        photo(h('img', { alt: `Photo ${i + 1}`, draggable: false }), `${l.id}/${pid}`), h('span', {}, i === 0 ? 'Cover' : String(i + 1)),
        h('div', {}, btn('‹', () => move(i, i - 1), '', { 'aria-label': 'Move earlier' }), btn('›', () => move(i, i + 1), '', { 'aria-label': 'Move later' }),
          btn('×', () => { order.splice(i, 1); draw(); }, '', { 'aria-label': 'Leave this photo out' })));
      return el;
    }), ...[...all.keys()].filter(p => !order.includes(p)).map(pid => h('div', { class: 'ph off', title: 'Left out. Click to add back.', onclick: () => { order.push(pid); draw(); } },
      photo(h('img', { alt: 'Photo left out' }), `${l.id}/${pid}`))));
  }
  draw();
  const shuffle = () => { for (let i = order.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; } draw(); };
  const field = ([key, label]) => {
    const value = d[key] || '', opts = key.endsWith('_color') ? OPTIONS.color : OPTIONS[key];
    const hit = opts?.find(o => low(o) === low(value)) || (key === 'vehicle_type' && low(value).startsWith('car') ? 'Car/Truck' : '');
    inputs[key] = key === 'description' ? h('textarea', { rows: 8, value })
      : opts ? h('select', {}, [...(value && !hit ? [value] : value ? [] : ['']), ...opts].map(o => h('option', { value: o, selected: o === (hit || value) }, o || 'Choose...')))
      : h('input', { value });
    return h('label', { class: (key === 'description' ? 'full ' : '') + (missing.includes(label) ? 'miss' : '') }, label, inputs[key]);
  };
  dialog(true, close => h('div', { class: 'stack' }, h('h2', {}, titleOf(l)),
    h('p', { class: 'soft' }, 'Changes are used when you post or repost. They do not change the listing that is on Facebook now.'),
    h('div', { class: 'row' }, h('h3', { class: 'grow' }, 'Photos'), h('span', { class: 'soft' }, 'Drag to reorder'), btn('Shuffle', shuffle)), gallery,
    l.videos?.length ? [h('h3', {}, 'Videos'), h('div', { class: 'vids' }, l.videos.map((v, i) =>
      photo(h('video', { controls: true, preload: 'metadata', 'aria-label': `Video ${i + 1}` }), `${l.id}/${v.id}`)))] : '',
    h('h3', {}, 'Details'), h('div', { class: 'fields' }, Object.entries(FIELDS).map(field)),
    h('div', { class: 'row' }, btn('Undo all edits', guard(async () => { await db.update('listings', id, x => { x.edits = {}; delete x.photoOrder; }); close(); await load(); }), 'link'),
      h('span', { class: 'grow' }), btn('Cancel', close), btn('Save', guard(async () => {
        if (!order.length) throw new Error('Keep at least one photo.');
        await db.update('listings', id, x => {
          const edits = {};
          for (const [k, el] of Object.entries(inputs)) {
            const v = k === 'description' ? el.value.trim() : norm(el.value), was = x.details[k] || '';
            if (v !== (k === 'description' ? was.trim() : norm(was)) && !(k === 'vehicle_type' && v === 'Car/Truck' && low(was).startsWith('car'))) edits[k] = v;
          }
          x.edits = edits;
          x.photoOrder = order;
        });
        close();
        await load();
        toast('Saved.');
      }), 'primary'))));
}

// ---- import ----
function importTab() {
  const off = !S.account;
  const mode = (v, text) => h('label', { class: S.mode === v ? 'on' : '' }, h('input', { type: 'radio', name: 'mode', checked: S.mode === v, onchange: () => { S.mode = v; S.scanJob = ''; S.pick.clear(); render(); } }), text);
  const scan = S.jobs.find(j => j.id === S.scanJob), cards = scan?.status === 'finished' ? scan.result || [] : null;
  const allOn = cards?.length && cards.every(c => S.pick.has(c.key));
  const start = guard(async job => { await ask('addJob', { job: { type: 'import', mode: S.mode, ...job } }); S.tab = 'activity'; await load(); });
  return [
    h('div', { class: 'panel' }, h('h2', {}, 'Import from Facebook'),
      h('p', { class: 'soft' }, off ? 'Log in to Facebook in this Chrome profile first.' : `From ${S.account.name}, the account open in Chrome now.`),
      h('div', { class: 'seg', role: 'radiogroup', 'aria-label': 'Which listings' }, mode('active', 'Active'), mode('sold', 'Sold'), mode('both', 'Both')),
      h('div', { class: 'row' }, btn('Import all', () => start({}), 'primary', { disabled: off }),
        btn('Choose listings', guard(async () => { S.pick.clear(); S.scanJob = await ask('addJob', { job: { type: 'scan', mode: S.mode } }); await load(); }), '', { disabled: off || scan?.status === 'waiting' || scan?.status === 'running' }),
        btn('Schedule', () => { const t = timing(false); dialog(false, close => h('div', { class: 'stack' }, h('h2', {}, 'Schedule an import'), t.view,
          h('div', { class: 'row' }, h('span', { class: 'grow' }), btn('Cancel', close), btn('Schedule', guard(async () => { await start(t.read()); close(); }), 'primary')))); }, '', { disabled: off })),
      scan && !cards && h('p', { class: 'soft' }, 'Looking at your listings. This can take a minute...'),
      cards && scan.items[0].status !== 'done' && h('p', { class: 'badtext' }, scan.items[0].message),
      cards && scan.items[0].status === 'done' && !cards.length && h('p', {}, 'No listings found.'),
      cards?.length ? [
        h('div', { class: 'row' }, h('label', { class: 'opt grow' }, h('input', { type: 'checkbox', checked: !!allOn, onchange: () => { for (const c of cards) allOn ? S.pick.delete(c.key) : S.pick.add(c.key); render(); } }), `Select all ${cards.length}`),
          btn(`Import ${S.pick.size} selected`, () => start({ keys: [...S.pick] }), 'primary', { disabled: !S.pick.size })),
        h('div', { class: 'grid' }, cards.map(c => {
          const on = S.pick.has(c.key), toggle = () => { on ? S.pick.delete(c.key) : S.pick.add(c.key); render(); };
          return h('div', { class: `item${on ? ' on' : ''}` }, h('input', { class: 'tick', type: 'checkbox', checked: on, 'aria-label': `Select ${c.title}`, onchange: toggle }),
            h('img', { class: 'pic', alt: '', src: c.image || '', onclick: toggle }),
            h('div', { class: 'body' }, h('b', {}, c.title), h('div', { class: 'line' }, h('span', {}, c.price), tag(c.status))));
        }))] : ''),
    h('div', { class: 'panel' }, h('h2', {}, 'Move listings to another PC'),
      h('p', {}, 'Download all your listings in one file, then open that file in Sub on the other PC or Chrome profile.'),
      h('p', { class: 'soft' }, 'Listings that are already there are skipped.'),
      h('div', { class: 'row' }, btn(`Download all ${plural(S.listings.length, 'listing')}`, () => exportDialog(S.listings), 'primary', { disabled: !S.listings.length }), btn('Open a Sub file', openFile))),
  ];
}

// ---- files ----
function exportDialog(list) {
  dialog(false, close => h('div', { class: 'stack' }, h('h2', {}, `Export ${plural(list.length, 'listing')}`),
    h('p', {}, 'You get one file with all details, photos and videos. Open it in Sub on another PC or Chrome profile.'),
    h('p', { class: 'soft' }, 'It has no passwords, but anyone with the file can see these listings.'),
    h('div', { class: 'row' }, h('span', { class: 'grow' }), btn('Cancel', close), btn('Export', guard(async e => {
      e.target.disabled = true;
      e.target.textContent = 'Preparing...';
      try {
        const files = [], out = [];
        for (const [n, l] of list.entries()) {
          e.target.textContent = `Preparing ${n + 1} of ${list.length}...`;
          const copy = structuredClone(l);
          for (const key of ['notes', 'repostingFrom']) delete copy[key];
          for (const m of [...(copy.photos || []), ...(copy.videos || [])]) {
            const blob = await db.get('blobs', `${l.id}/${m.id}`);
            if (blob) files.push({ name: `media/${l.id}/${m.id}`, blob });
          }
          out.push(copy);
        }
        const json = new Blob([JSON.stringify({ format: 'sub-listings', version: 1, exportedAt: Date.now(), listings: out })], { type: 'application/json' });
        const who = [...new Set(list.map(l => l.accountName))].join('-').replace(/[^\w-]+/g, '-').slice(0, 40);
        const zip = await makeZip([{ name: 'listings.json', blob: json }, ...files]);
        save(zip, `sub-listings-${who}-${new Date().toISOString().slice(0, 10)}.zip`);
        log(`Exported ${list.length} listings`, { files: files.length, MB: Math.round(zip.size / 1e5) / 10, videos: out.reduce((n, l) => n + (l.videos?.length || 0), 0) });
        close();
      } finally { e.target.disabled = false; e.target.textContent = 'Export'; }
    }), 'primary'))));
}
function openFile() {
  const pick = h('input', { type: 'file', accept: '.zip' });
  pick.onchange = guard(async () => { toast('Opening the file...'); log('Opening a Sub file', { name: pick.files[0]?.name, MB: Math.round((pick.files[0]?.size || 0) / 1e5) / 10 }); const r = await importFile(pick.files[0]); log('File opened', r); S.tab = 'listings'; await load(); toast(`Added ${plural(r.added, 'listing')}.` + (r.skipped ? ` Skipped ${r.skipped} you already have.` : '')); });
  pick.click();
}
const MEDIA = ['image/jpeg', 'image/png', 'image/webp', 'video/mp4', 'video/webm', 'video/quicktime'];
export async function importFile(file) {
  const zip = await readZip(file), bad = new Error('This is not a Sub listings file.');
  if (!zip.has('listings.json')) throw bad;
  let data;
  try { data = JSON.parse(await (await zip.get('listings.json')()).text()); } catch { throw bad; }
  if (data?.format !== 'sub-listings' || !Array.isArray(data.listings)) throw bad;
  if (data.version > 1) throw new Error('This file was made by a newer version of Sub. Update Sub first.');
  const have = await db.all('listings');
  const text = (v, n = 300) => (typeof v === 'string' || typeof v === 'number' ? String(v).slice(0, n) : '');
  const known = o => Object.fromEntries([...Object.keys(FIELDS), 'title'].filter(k => o && typeof o[k] === 'string').map(k => [k, text(o[k], k === 'description' ? 20000 : 300)]));
  let added = 0, skipped = 0;
  for (const l of data.listings) {
    if (!l || typeof l !== 'object') continue;
    const uid = text(l.uid, 60), accountId = text(l.accountId, 30), fbId = text(l.fbId, 30);
    if (have.some(x => (uid && x.uid === uid) || (fbId && x.fbId === fbId && x.accountId === accountId))) { skipped++; continue; }
    const id = crypto.randomUUID();
    const media = async list => {
      const out = [];
      for (const m of Array.isArray(list) ? list : []) {
        const mid = text(m?.id, 60), entry = zip.get(`media/${text(l.id, 60)}/${mid}`);
        if (!/^[a-f0-9]+$/.test(mid) || !MEDIA.includes(m.type) || !entry) continue;
        const blob = await entry();
        await db.put('blobs', new Blob([blob], { type: m.type }), `${id}/${mid}`);
        out.push({ id: mid, type: m.type, size: blob.size });
      }
      return out;
    };
    const rec = { id, uid: uid || crypto.randomUUID(), accountId, accountName: text(l.accountName) || 'Another account', fbId, editUrl: '', awaitingId: !!l.awaitingId,
      status: ['active', 'sold', 'deleted', 'reposted'].includes(l.status) ? l.status : 'active', details: known(l.details), edits: known(l.edits),
      photos: await media(l.photos), videos: await media(l.videos), listedDate: text(l.listedDate), clicks: Number(l.clicks) || null, notes: [], importedAt: Date.now(),
      posts: (Array.isArray(l.posts) ? l.posts : []).map(p => ({ accountId: text(p?.accountId, 30), name: text(p?.name), at: Number(p?.at) || 0 })) };
    const order = (Array.isArray(l.photoOrder) ? l.photoOrder : []).filter(p => rec.photos.some(x => x.id === p));
    if (order.length) rec.photoOrder = order;
    await db.put('listings', rec);
    have.push(rec);
    added++;
  }
  return { added, skipped };
}

// ---- activity ----
function activity() {
  const jobs = S.jobs.filter(j => j.type !== 'scan').sort((a, b) => b.createdAt - a.createdAt);
  if (!jobs.length) return h('div', { class: 'empty panel' }, h('h2', {}, 'Nothing here yet'), h('p', { class: 'soft' }, 'Imports, posts, reposts and deletions appear here.'));
  const done = jobs.filter(j => j.status === 'finished');
  return [h('div', { class: 'row pad' }, h('h2', { class: 'grow' }, 'Activity'), btn('Clear finished', guard(async () => { for (const j of S.jobs.filter(x => x.status === 'finished')) await db.del('jobs', j.id); await load(); }), '', { disabled: !done.length })),
    jobs.map(j => {
      const retry = j.items.filter(i => i.listingId && ['failed', 'stopped', 'missed'].includes(i.status));
      return h('div', { class: 'panel job' },
        h('div', { class: 'row' }, h('h3', { class: 'grow' }, `${TYPE[j.type]}${j.items[0]?.listingId ? `: ${plural(j.items.length, 'listing')}` : ''}`),
          h('span', { class: 'soft' }, `${j.accountName}, ${j.status === 'waiting' && j.nextAt > Date.now() ? `next at ${when(j.nextAt)}` : when(j.createdAt)}`),
          j.status !== 'finished' && btn('Stop', guard(() => ask('cancelJob', { id: j.id })), 'danger'),
          j.status === 'finished' && retry.length ? btn('Try again', guard(async () => {
            if (j.type === 'delete' && !await sure(`Delete ${plural(retry.length, 'listing')} from Facebook?`, 'Delete')) return;
            await ask('addJob', { job: { type: j.type, listingIds: retry.map(i => i.listingId), delayMs: j.delayMs } });
            await load();
          })) : ''),
        h('ul', {}, j.items.map(i => h('li', {}, tag(i.status), h('span', { class: 'grow' }, i.title, i.message && h('div', { class: i.status === 'failed' ? 'badtext' : 'soft' }, i.message))))),
        j.problems?.length ? h('div', { class: 'warntext' }, j.problems.map(p => h('div', {}, p))) : '');
    })];
}

// ---- help ----
const REPORT_ABOUT = 'The report has recent steps, errors, listing names and pictures of the Facebook page where a job failed. It has no passwords.';
function help() {
  const msgs = (S.care?.messages || []).slice(-5).reverse();
  const state = m => m.status === 'sent' ? h('span', { class: 'tag done' }, 'Sent') : h('span', { class: 'tag waiting' }, m.status === 'sending' && !m.error ? 'Sending' : 'Not sent yet, Sub keeps trying');
  return [
    SUPPORT_URL ? h('div', { class: 'panel' }, h('h2', {}, 'Customer care'),
      h('p', {}, 'Tell us what went wrong. Sub sends a report with your message, so we can see where the problem is.'),
      h('p', { class: 'soft' }, REPORT_ABOUT),
      h('textarea', { id: 'care', rows: 4, maxLength: 5000, placeholder: 'What happened?', 'aria-label': 'Your message', value: S.careText, oninput: e => { S.careText = e.target.value; } }),
      h('div', { class: 'row' }, btn(S.carePics.length ? `${plural(S.carePics.length, 'picture')} added` : 'Add pictures', pickPictures),
        S.carePics.length ? btn('Remove pictures', () => { S.carePics = []; render(); }, 'link') : '', h('span', { class: 'grow' }), btn('Send', guard(sendCare), 'primary')),
      msgs.length ? h('div', { class: 'grid' }, msgs.map(m => h('div', { class: 'item' }, h('div', { class: 'body' },
        h('div', { class: 'line' }, h('b', {}, `Message ${m.ticket}`), state(m), h('span', { class: 'soft' }, when(m.createdAt))),
        m.text && h('div', { class: 'note' }, m.text),
        (m.replies || []).map(r => h('div', { class: 'reply' }, h('b', {}, `Reply, ${when(r.at)}`), h('div', { class: 'note' }, r.text))))))) : '',
      h('div', {}, btn('Download report', guard(report), 'link')))
    : h('div', { class: 'panel' }, h('h2', {}, 'Something went wrong?'),
      h('p', {}, 'Download the report and send the file to whoever gave you Sub.'),
      h('p', { class: 'soft' }, REPORT_ABOUT),
      h('div', {}, btn('Download report', guard(report), 'primary'))),
    h('div', { class: 'panel' }, h('h2', {}, 'Updates'), h('p', {}, `You have Sub ${VERSION}.`),
      h('div', { class: 'row' }, btn('Check for updates', guard(async () => { const u = await ask('checkUpdate'); await load(); toast(u ? `Sub ${u} is ready. Click Update now.` : 'You have the latest version.'); })),
        S.update && btn('Update now', runUpdate, 'primary')),
      S.update && updateHelp()),
  ];
}
async function report() {
  save(await buildReport(), `sub-report-${new Date().toISOString().slice(0, 16).replace(/[T:]/g, '-')}.zip`);
  log('Report downloaded');
}
function pickPictures() {
  const pick = h('input', { type: 'file', accept: 'image/*', multiple: true });
  pick.onchange = guard(() => {
    const files = [...S.carePics, ...pick.files];
    if (files.length > 5) throw new Error('You can add up to 5 pictures.');
    if (files.some(f => f.size > 15e6)) throw new Error('Each picture must be under 15 MB.');
    S.carePics = files;
    render();
  });
  pick.click();
}
/** Pictures go out as JPEG, at most 1800 pixels wide, like in the desktop app. */
async function jpeg(file) {
  const img = await createImageBitmap(file).catch(() => { throw new Error('One of the pictures could not be opened. Use a JPG or PNG picture.'); });
  const k = Math.min(1, 1800 / Math.max(img.width, img.height)), c = new OffscreenCanvas(Math.round(img.width * k), Math.round(img.height * k)), g = c.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height);
  return c.convertToBlob({ type: 'image/jpeg', quality: 0.85 });
}
async function sendCare(e) {
  if (!S.careText.trim() && !S.carePics.length && !await sure('Send only the report, without a message?', 'Send')) return;
  e.target.disabled = true;
  try {
    const pictures = [];
    for (const f of S.carePics) { const key = `care/${crypto.randomUUID()}`; await db.put('blobs', await jpeg(f), key); pictures.push(key); }
    await ask('careSend', { text: S.careText, pictures });
    S.careText = ''; S.carePics = [];
    await load();
    toast('Thank you. Your message is on its way. The reply shows here.');
  } finally { e.target.disabled = false; }
}

// ---- data ----
let loading = null;
async function load() {
  [S.listings, S.jobs] = await Promise.all([db.all('listings'), db.all('jobs')]);
  const st = await chrome.storage.local.get(['update', 'care', 'updateClickedAt']);
  S.update = st.update || '';
  S.care = st.care || null;
  S.updateStuck = !!(S.update && st.updateClickedAt && Date.now() - st.updateClickedAt > 3 * 60e3);
  if (S.tab === 'help' && S.care?.unread && document.visibilityState === 'visible') ask('careSeen').catch(() => {});
  for (const id of S.selected) if (!S.listings.some(l => l.id === id)) S.selected.delete(id);
  render();
}
const reload = () => { loading ||= setTimeout(() => { loading = null; load(); }, 300); };
async function account() {
  try { const a = await ask('account'); if (a?.id !== S.account?.id || a?.name !== S.account?.name) { S.account = a; render(); } } catch { /* starting */ }
}
chrome.runtime.onMessage.addListener(m => { if (m.op === 'changed') reload(); });
chrome.storage.onChanged.addListener(c => { if (c.care || c.update) reload(); });
addEventListener('focus', account);
load().then(account);
setInterval(account, 15000);
setInterval(() => { if (S.update) reload(); }, 60000);   // notices an update that did not start
log(`Opened ${PANEL ? 'over Facebook' : 'in a tab'}`, { version: VERSION, size: `${innerWidth}x${innerHeight}` });
