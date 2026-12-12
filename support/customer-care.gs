/**
 * Sub customer care: emails each client message with its report to RECEIVER, and gives Sub the replies.
 * It runs as a Google Apps Script web app in the support Gmail account, the same mailbox the desktop app used.
 *
 * One-time setup, signed in to the support Gmail account:
 * 1. Open https://script.google.com and click New project. Delete what is there and paste this whole file.
 * 2. Set RECEIVER below to the address that should get the messages. Click Save.
 * 3. Click Deploy, New deployment. Choose the type Web app. Execute as: Me. Who has access: Anyone. Click Deploy
 *    and allow the access Google asks for (Advanced, Go to project, Allow).
 * 4. Copy the Web app URL (it ends in /exec) into SUPPORT_URL in extension/src/config.js.
 * After changing this file later: Deploy, Manage deployments, edit, Version: New version. The URL stays the same.
 *
 * To answer, reply to the email from RECEIVER. The reply shows in the client's Sub, under Help.
 * The subject keeps the client code, for example [Sub K7Q2MXABCD12 #3]; do not remove it.
 */
const RECEIVER = 'you@example.com';
const PER_HOUR = 10;     // messages from one client
const PER_DAY = 90;      // all messages; Gmail allows 100 a day

function doPost(e) {
  try {
    const d = JSON.parse(e.postData.contents);
    const code = String(d.code || ''), ticket = Math.floor(Number(d.ticket));
    if (d.action !== 'send' || !/^[A-Z0-9]{12}$/.test(code) || !(ticket > 0)) return out({ ok: false, error: 'Unknown request.' });
    if (!allowed(code)) return out({ ok: false, error: 'Too many messages. Sub will try again later.' });
    let size = 0;
    const files = (Array.isArray(d.attachments) ? d.attachments : []).slice(0, 7).map(a => {
      const bytes = Utilities.base64Decode(String(a.data || ''));
      size += bytes.length;
      const type = /^(image\/jpeg|application\/zip)$/.test(a.type) ? a.type : 'application/octet-stream';
      return Utilities.newBlob(bytes, type, String(a.name || 'file').replace(/[^\w.-]/g, '_').slice(0, 60));
    });
    if (size > 24e6) return out({ ok: false, error: 'The message is too large.' });
    const text = String(d.text || '').slice(0, 5000);
    MailApp.sendEmail({
      to: RECEIVER,
      subject: `Sub customer care [Sub ${code} #${ticket}]`,
      body: `${text || 'No message'}\n\n---\nSub ${String(d.version || '').slice(0, 20)}, client ${code}, message ${ticket}. The report is attached.`,
      name: 'Sub customer care',
      attachments: files,
    });
    return out({ ok: true });
  } catch (err) {
    return out({ ok: false, error: `The message could not be sent: ${err.message}` });
  }
}

function doGet(e) {
  const code = String(e.parameter.code || '');
  if (e.parameter.action !== 'replies' || !/^[A-Z0-9]{12}$/.test(code)) return out({ ok: false, error: 'Unknown request.' });
  const cache = CacheService.getScriptCache(), hit = cache.get('r' + code);
  if (hit) return ContentService.createTextOutput(hit).setMimeType(ContentService.MimeType.JSON);
  const replies = [];
  for (const thread of GmailApp.search(`"${code}" newer_than:60d`, 0, 30)) {
    for (const m of thread.getMessages().slice(1)) {        // the first one is the client's message
      const from = ((m.getFrom().match(/<([^>]+)>/) || [])[1] || m.getFrom()).trim().toLowerCase();
      const tag = m.getSubject().match(/\[Sub ([A-Z0-9]{12}) #(\d+)\]/);
      if (from !== RECEIVER.toLowerCase() || !tag || tag[1] !== code) continue;
      const text = clean(m.getPlainBody());
      if (text) replies.push({ id: m.getId(), ticket: Number(tag[2]), text: text.slice(0, 10000), at: m.getDate().toISOString() });
    }
  }
  const body = JSON.stringify({ ok: true, replies });
  cache.put('r' + code, body, 60);
  return ContentService.createTextOutput(body).setMimeType(ContentService.MimeType.JSON);
}

function allowed(code) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const cache = CacheService.getScriptCache(), hour = Number(cache.get('h' + code) || 0);
    const props = PropertiesService.getScriptProperties(), day = 'd' + new Date().toISOString().slice(0, 10), today = Number(props.getProperty(day) || 0);
    if (hour >= PER_HOUR || today >= PER_DAY) return false;
    cache.put('h' + code, String(hour + 1), 3600);
    props.getKeys().filter(k => k.startsWith('d') && k !== day).forEach(k => props.deleteProperty(k));
    props.setProperty(day, String(today + 1));
    return true;
  } finally { lock.releaseLock(); }
}

/** The reply without the quoted original message. */
function clean(text) {
  text = String(text || '').replace(/\r\n?/g, '\n');
  let cut = text.length;
  for (const marker of [/^\s*On\b[\s\S]{0,300}?\bwrote:\s*$/im, /^\s*-{2,}\s*Original Message\s*-{2,}/im, /^\s*From:\s.+$/im, /^\s*_{10,}\s*$/m, /^\s*>/m]) {
    const m = text.match(marker);
    if (m && m.index < cut) cut = m.index;
  }
  return text.slice(0, cut).trim().replace(/\n{3,}/g, '\n\n');
}

const out = o => ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
