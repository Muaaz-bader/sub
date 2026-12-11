// Updates Sub from inside Chrome: downloads the latest release and writes it over Sub's own folder.
import * as db from './db.js';
import { readZip } from './zip.js';
import { UPDATE_REPO } from './config.js';

const VERSION = chrome.runtime.getManifest().version;
const KEY = 'updateFolder';
export const newer = (a, b) => { const [x, y] = [a, b].map(v => String(v).replace(/^v/, '').split('.').map(Number)); for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); return false; };

export async function latestRelease() {
  // The "latest" link forwards to the newest version. Unlike GitHub's API it has no hourly limit.
  const r = await fetch(`https://github.com/${UPDATE_REPO}/releases/latest`, { cache: 'no-store' }).catch(() => null);
  const version = r?.ok && (r.url.match(/\/releases\/tag\/v([\d.]+)$/) || [])[1];
  if (!version) throw new Error('Could not check for updates. Try again later.');
  return { version, url: `https://github.com/${UPDATE_REPO}/releases/download/v${version}/Sub.zip` };
}

export const savedFolder = () => db.get('blobs', KEY).catch(() => null);
export const allowed = async folder => !!folder && await folder.queryPermission({ mode: 'readwrite' }) === 'granted';

async function write(folder, name, data) {
  const w = await (await folder.getFileHandle(name, { create: true })).createWritable();
  await w.write(data);
  await w.close();
}
/** Chrome is slow to write script files, so unchanged ones are skipped. */
async function same(folder, name, blob) {
  try {
    const now = await (await folder.getFileHandle(name)).getFile();
    if (now.size !== blob.size) return false;
    const [a, b] = await Promise.all([now, blob].map(async x => new Uint8Array(await x.arrayBuffer())));
    return a.every((v, i) => v === b[i]);
  } catch { return false; }
}
/** True only for the folder Chrome is really running Sub from. */
async function isOurs(folder) {
  try {
    const m = JSON.parse(await (await (await folder.getFileHandle('manifest.json')).getFile()).text());
    if (m.name !== 'Sub') return false;
    const code = crypto.randomUUID();
    await write(folder, 'check.txt', code);
    try { return await (await fetch(chrome.runtime.getURL('check.txt'), { cache: 'no-store' })).text() === code; }
    finally { await folder.removeEntry('check.txt').catch(() => {}); }
  } catch { return false; }
}
/** Accepts Sub's folder or the one just above it. */
export async function useFolder(picked) {
  const inside = await picked.getDirectoryHandle('extension').catch(() => null);
  for (const folder of [picked, inside]) if (folder && await isOurs(folder)) { await db.put('blobs', folder, KEY); return folder; }
  throw new Error('That is not the folder Chrome is running Sub from. Please choose again.');
}

export async function install(folder, progress) {
  progress('Downloading...');
  const { version, url } = await latestRelease();
  if (!newer(version, VERSION)) throw new Error('You already have the latest version.');
  const r = await fetch(url, { cache: 'no-store' });
  if (!r.ok) throw new Error('The download failed. Try again later.');
  const file = await r.blob(), damaged = new Error('The download is damaged. Try again.');
  const zip = await readZip(file), files = new Map();
  for (const [name, get] of zip) {
    if (!/^[\w-][\w.-]*(\/[\w-][\w.-]*)*$/.test(name)) throw damaged;
    files.set(name, await get());
  }
  const m = files.has('manifest.json') ? JSON.parse(await files.get('manifest.json').text()) : {};
  if (m.name !== 'Sub' || m.version !== version) throw damaged;
  // The manifest goes last: Sub restarts only once everything else is in place.
  const names = [...[...files.keys()].filter(n => n !== 'manifest.json'), 'manifest.json'];
  for (const [i, name] of names.entries()) {
    progress(`Installing ${i + 1} of ${names.length}...`);
    const path = name.split('/'), leaf = path.pop();
    let dir = folder;
    for (const p of path) dir = await dir.getDirectoryHandle(p, { create: true });
    if (!await same(dir, leaf, files.get(name))) await write(dir, leaf, files.get(name));
  }
  progress('Restarting Sub...');
  chrome.runtime.sendMessage({ from: 'app', op: 'restart' }).catch(() => {});
}
