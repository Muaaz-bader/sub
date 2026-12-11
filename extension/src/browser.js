// The Facebook work tab (kept in the background): navigation, page calls, and real mouse/keyboard input.
import { sleep } from './util.js';
import { log } from './db.js';

export class Stopped extends Error { constructor() { super('Stopped.'); } }

/** The account Facebook is currently using in this Chrome profile. */
export async function currentAccount() {
  const read = async name => (await chrome.cookies.get({ url: 'https://www.facebook.com/', name }))?.value || '';
  const id = await read('i_user') || await read('c_user');
  if (!id) return null;
  const { names = {} } = await chrome.storage.local.get('names');
  if (!names[id]) {
    try {
      const html = await (await fetch('https://www.facebook.com/marketplace/', { credentials: 'include' })).text();
      const m = html.match(/"CurrentUserInitialData"[\s\S]{0,1500}?"NAME":"((?:[^"\\]|\\.)*)"/);
      if (m) { names[id] = JSON.parse(`"${m[1]}"`); await chrome.storage.local.set({ names }); }
    } catch { /* the id is enough */ }
  }
  return { id, name: names[id] || `Account ${id.slice(-5)}` };
}

const KEYS = { Enter: [13, 'Enter', '\r'], Escape: [27, 'Escape'], Backspace: [8, 'Backspace'], Tab: [9, 'Tab'], ' ': [32, 'Space', ' '], a: [65, 'KeyA', 'a'] };

export class Work {
  closed = false; attached = false; published = false; accountId = '';

  static async open(accountId) {
    const w = new Work();
    w.accountId = accountId;
    const here = await chrome.windows.getLastFocused({ windowTypes: ['normal'] }).catch(() => null);
    const tab = here?.type === 'normal' ? await chrome.tabs.create({ windowId: here.id, url: 'about:blank', active: false })
      : (await chrome.windows.create({ url: 'about:blank', focused: false })).tabs[0];
    w.tabId = tab.id;
    await chrome.tabs.update(w.tabId, { autoDiscardable: false, muted: true }).catch(() => {});
    w.onRemoved = id => { if (id === w.tabId) { w.closed = true; w.leave?.(true); } };
    w.onDetach = src => { if (src.tabId === w.tabId) w.attached = false; };
    w.onEvent = (src, method, params) => {
      if (src.tabId !== w.tabId) return;
      if (method === 'Page.javascriptDialogOpening') w.cdp('Page.handleJavaScriptDialog', { accept: true }).catch(() => {});
      // Chrome can leave a page call unanswered forever once its page is gone.
      if (method === 'Page.frameNavigated' && !params.frame.parentId) w.leave?.(true);
    };
    chrome.tabs.onRemoved.addListener(w.onRemoved);
    chrome.debugger.onDetach.addListener(w.onDetach);
    chrome.debugger.onEvent.addListener(w.onEvent);
    await w.attach().catch(e => log('browser', `Real clicks are unavailable: ${e.message}`));
    return w;
  }
  async close() {
    chrome.tabs.onRemoved.removeListener(this.onRemoved);
    chrome.debugger.onDetach.removeListener(this.onDetach);
    this.closed = true;
    await chrome.tabs.remove(this.tabId).catch(() => {});
    await sleep(500);   // a "leave this page?" question is still answered
    chrome.debugger.onEvent.removeListener(this.onEvent);
  }
  stop() { this.stopped = true; return this.close(); }
  check() { if (this.stopped) throw new Stopped(); if (this.closed) throw new Error('The Facebook tab Sub was using was closed.'); }
  async sleep(ms) { this.check(); await sleep(ms); this.check(); }

  cdp(method, params = {}) { return chrome.debugger.sendCommand({ tabId: this.tabId }, method, params); }
  async attach() {
    await chrome.debugger.attach({ tabId: this.tabId }, '1.3');
    this.attached = true;
    await this.cdp('Page.enable');
    // Makes Facebook run at full speed in a background tab, at a desktop size whatever the window's size.
    await this.cdp('Emulation.setFocusEmulationEnabled', { enabled: true }).catch(() => {});
    await this.cdp('Emulation.setDeviceMetricsOverride', { width: 1300, height: 900, deviceScaleFactor: 0, mobile: false }).catch(() => {});
    await chrome.tabs.setZoomSettings(this.tabId, { scope: 'per-tab' }).catch(() => {});
    await chrome.tabs.setZoom(this.tabId, 1).catch(() => {});
  }
  async input(m) {
    this.check();
    if (!this.attached) await this.attach();
    if (m.kind === 'click') {
      if (m.publish && this.published) return;
      const at = { x: m.x, y: m.y, button: 'left', clickCount: 1 };
      await this.cdp('Input.dispatchMouseEvent', { ...at, type: 'mouseMoved', button: 'none' });
      await this.cdp('Input.dispatchMouseEvent', { ...at, type: 'mousePressed' });
      if (m.publish) this.published = true;
      await this.cdp('Input.dispatchMouseEvent', { ...at, type: 'mouseReleased' });
    } else if (m.kind === 'type') {
      if (m.text.length > 80) return this.cdp('Input.insertText', { text: m.text });
      for (const ch of m.text) {
        await this.cdp('Input.dispatchKeyEvent', { type: 'keyDown', text: ch, key: ch, unmodifiedText: ch });
        await this.cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: ch });
        await sleep(15);
      }
    } else {
      const [code, name, text] = KEYS[m.key], base = { key: m.key, code: name, windowsVirtualKeyCode: code, modifiers: m.ctrl ? 2 : 0 };
      await this.cdp('Input.dispatchKeyEvent', { ...base, type: text && !m.ctrl ? 'keyDown' : 'rawKeyDown', ...(text && !m.ctrl ? { text } : {}),
        ...(m.ctrl && m.key === 'a' ? { commands: ['selectAll'] } : {}) });
      await this.cdp('Input.dispatchKeyEvent', { ...base, type: 'keyUp' });
    }
  }
  async screenshot() {
    if (!this.attached || this.closed) return null;
    const r = await Promise.race([this.cdp('Page.captureScreenshot', { format: 'jpeg', quality: 55 }), sleep(8000)]);
    if (!r) return null;
    return (await fetch('data:image/jpeg;base64,' + r.data)).blob();
  }

  /** Runs one function of page.js inside the Facebook tab. */
  async call(name, ...args) {
    for (let attempt = 0; attempt < 3; attempt++) {
      this.check();
      let result, publishedFor = 0;
      try {
        const left = new Promise(ok => { this.leave = ok; });
        const timer = setInterval(() => { if (this.published && name === 'fillAndPublish' && ++publishedFor > 20) this.leave(true); }, 1000);
        const run = chrome.scripting.executeScript({ target: { tabId: this.tabId }, args: [name, args], func: async (n, a) => {
          if (!globalThis.__sub) return { inject: true };
          try { return { value: (await globalThis.__sub[n](...a)) ?? null }; } catch (e) { return { error: e.message || String(e) }; }
        } });
        run.catch(() => {});
        try { result = await Promise.race([run.then(r => r[0]), left.then(() => null)]); } finally { clearInterval(timer); this.leave = null; }
      } catch (e) { this.check(); throw new Error(`The Facebook page changed while Sub was working. (${e.message})`); }
      const r = result?.result;
      this.check();
      if (!r) throw Object.assign(new Error('The Facebook page changed while Sub was working.'), { navigated: true });
      if (r.error) throw new Error(r.error);
      if (!r.inject) return r.value;
      await chrome.scripting.executeScript({ target: { tabId: this.tabId }, files: ['src/page.js'] });
    }
    throw new Error('Sub could not start on the Facebook page.');
  }
  /** Opens a listing card; leaving the page is an expected outcome. */
  async openCard(index) { try { await this.call('clickCard', index); } catch (e) { if (!e.navigated) throw e; } }
  async until(fn, timeout, message, poll = 500) {
    const end = Date.now() + timeout;
    let last;
    for (;;) {
      this.check();
      try { const v = await fn(); if (v) return v; } catch (e) { this.check(); last = e; }
      if (Date.now() >= end) throw new Error(message || last?.message || 'Facebook took too long to respond.');
      await sleep(poll);
    }
  }
  async goto(url, timeout = 90000) {
    this.check();
    const inTab = func => chrome.scripting.executeScript({ target: { tabId: this.tabId }, func }).then(r => r[0]?.result);
    await inTab(() => { globalThis.__subLeaving = true; }).catch(() => {});   // so the old page is never mistaken for the new one
    await chrome.tabs.update(this.tabId, { url });
    await this.sleep(700);
    // Facebook can keep loading forever; a usable page is enough.
    await this.until(async () => {
      const tab = await chrome.tabs.get(this.tabId);
      if (/facebook\.com\/(login|checkpoint|recover)/.test(tab.url || '')) return true;
      return inTab(() => !globalThis.__subLeaving && !!document.querySelector('[role="main"]'));
    }, timeout, 'Facebook did not load. Check your internet connection.');
    const { url: now = '' } = await chrome.tabs.get(this.tabId);
    if (/facebook\.com\/(login|checkpoint|recover)/.test(now)) throw new Error('Facebook wants you to log in or verify this account. Do that in Chrome, then try again.');
    await this.verifyAccount();
  }
  async verifyAccount() {
    const now = await currentAccount();
    if (!now) throw new Error('You are not logged in to Facebook in this Chrome profile.');
    if (this.accountId && now.id !== this.accountId) throw new Error('A different Facebook account is now open, so Sub stopped to stay safe.');
    return true;
  }
}
