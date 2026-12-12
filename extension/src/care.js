// Customer care: messages to the developer with the diagnostic report, sent by email through the support web app
// (support/customer-care.gs). Messages wait here until they are sent, so nothing is lost without internet.
import * as db from './db.js';
import { SUPPORT_URL } from './config.js';
import { buildReport } from './report.js';

const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const MAX_BYTES = 18e6;                 // email attachments, before base64
const POLL_MS = 5 * 60e3, ASK_FOR_DAYS = 7;   // only while a message waits for its first reply; Help asks too
export const enabled = () => !!SUPPORT_URL;

let chain = Promise.resolve();
/** One change at a time, so the page and the alarms never overwrite each other. */
const locked = fn => (chain = chain.then(fn, fn));
async function read() {
  const { care } = await chrome.storage.local.get('care');
  const s = { code: '', next: 1, unread: 0, messages: [], ...care };
  if (!s.code) { s.code = Array.from(crypto.getRandomValues(new Uint8Array(12)), b => LETTERS[b % 32]).join(''); await chrome.storage.local.set({ care: s }); }
  return s;
}
const write = s => chrome.storage.local.set({ care: s });
const change = fn => locked(async () => { const s = await read(); const out = await fn(s); await write(s); return out; });

/** pictures: keys of JPEG blobs the page saved. */
export async function send({ text = '', pictures = [] }) {
  if (!enabled()) throw new Error('Customer care is not set up in this version of Sub. Download the report instead.');
  text = String(text).trim().slice(0, 5000);
  const m = await change(s => {
    const m = { id: crypto.randomUUID(), ticket: s.next++, text, pictures: pictures.slice(0, 5).map(String), createdAt: Date.now(), status: 'sending', attempts: 0, replies: [] };
    s.messages.push(m);
    s.messages = s.messages.slice(-30);
    return m;
  });
  await db.log('care', `Message ${m.ticket} saved (${text.length} characters, ${m.pictures.length} pictures)`);
  deliver(m.id);
  return m.ticket;
}

const base64 = async blob => {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let out = '';
  for (let i = 0; i < bytes.length; i += 0x8000) out += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(out);
};

let sending = false;
async function deliver(id) {
  if (sending) return;
  sending = true;
  const alive = setInterval(() => chrome.runtime.getPlatformInfo(), 20000);   // a large upload must not let Chrome stop Sub
  try {
    const { code, messages } = await read();
    const m = messages.find(x => x.id === id);
    if (!m || m.status === 'sent') return;
    await change(s => { const x = s.messages.find(y => y.id === id); x.status = 'sending'; x.attempts++; x.lastAttempt = Date.now(); });
    let error = '';
    try {
      const pics = [];
      for (const [i, key] of m.pictures.entries()) { const b = await db.get('blobs', key); if (b) pics.push({ name: `picture-${i + 1}.jpg`, blob: b }); }
      let report = await buildReport();
      const room = MAX_BYTES - pics.reduce((n, p) => n + p.blob.size, 0);
      if (report.size > room) report = await buildReport({ shots: false });
      const files = [{ name: 'sub-report.zip', blob: report }, ...pics].filter(f => f.blob.size <= MAX_BYTES);
      const body = { action: 'send', code, ticket: m.ticket, text: m.text, version: chrome.runtime.getManifest().version,
        attachments: await Promise.all(files.map(async f => ({ name: f.name, type: f.blob.type || (f.name.endsWith('.zip') ? 'application/zip' : 'image/jpeg'), data: await base64(f.blob) }))) };
      const r = await fetch(SUPPORT_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(body) });
      const out = await r.json().catch(() => null);
      if (!r.ok || !out?.ok) throw new Error(out?.error || `The support server answered ${r.status}.`);
    } catch (e) { error = e.message || String(e); }
    await change(s => {
      const x = s.messages.find(y => y.id === id);
      if (!x) return;
      if (error) { x.status = 'queued'; x.error = error; } else { x.status = 'sent'; x.sentAt = Date.now(); delete x.error; }
    });
    if (error) await db.log('care', `Message ${m.ticket} not sent yet, will retry: ${error}`);
    else {
      await db.log('care', `Message ${m.ticket} sent`);
      for (const key of m.pictures) await db.del('blobs', key).catch(() => {});
    }
  } finally { clearInterval(alive); sending = false; }
}

/** From the minute alarm: resend waiting messages (waiting longer after each failure) and look for replies. */
export async function tick(force = false) {
  if (!enabled()) return;
  const s = await read();
  for (const m of s.messages) if (m.status !== 'sent' && (force || Date.now() - (m.lastAttempt || 0) > 60e3 * Math.min(10, m.attempts || 1))) await deliver(m.id);
  const asking = s.messages.some(m => m.status === 'sent' && !m.replies.length && Date.now() - m.createdAt < ASK_FOR_DAYS * 864e5);
  const any = s.messages.some(m => m.status === 'sent');
  if (any && (force || (asking && Date.now() - (s.polledAt || 0) > POLL_MS))) await poll();
}

async function poll() {
  await change(s => { s.polledAt = Date.now(); });
  const { code } = await read();
  let replies;
  try {
    const r = await fetch(`${SUPPORT_URL}?action=replies&code=${code}`, { cache: 'no-store' });
    const out = await r.json();
    if (!out?.ok) throw new Error(out?.error || `The support server answered ${r.status}.`);
    replies = Array.isArray(out.replies) ? out.replies : [];
  } catch (e) { await db.log('care', `Could not check for replies: ${e.message}`); return; }
  const added = await change(s => {
    let n = 0;
    for (const r of replies) {
      const m = s.messages.find(x => x.ticket === Number(r?.ticket));
      if (!m || !r.id || !r.text || m.replies.some(x => x.id === r.id)) continue;
      m.replies.push({ id: String(r.id).slice(0, 200), text: String(r.text).slice(0, 10000), at: Number(new Date(r.at)) || Date.now() });
      n++;
    }
    s.unread += n;
    return n;
  });
  if (added) {
    await db.log('care', `${added} new replies`);
    chrome.notifications.create({ type: 'basic', iconUrl: chrome.runtime.getURL('icons/128.png'), title: 'Sub customer care', message: 'You have a reply. Open Sub, then Help.' }).catch(() => {});
  }
}

export const seen = () => change(s => { s.unread = 0; });
