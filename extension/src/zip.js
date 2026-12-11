// Minimal ZIP writer (stored) and reader (stored + deflate).
const TABLE = Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xEDB88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
async function crc32(blob) {
  let c = 0xFFFFFFFF;
  const r = blob.stream().getReader();
  for (;;) { const { done, value } = await r.read(); if (done) break; for (let i = 0; i < value.length; i++) c = TABLE[(c ^ value[i]) & 255] ^ (c >>> 8); }
  return (c ^ 0xFFFFFFFF) >>> 0;
}
const rec = (size, fill) => { const v = new DataView(new ArrayBuffer(size)); fill(v); return v.buffer; };

/** files: [{name, blob}] */
export async function makeZip(files) {
  const total = files.reduce((n, f) => n + f.blob.size, 0);
  if (total > 3.9e9 || files.length > 65000) throw new Error('That is too much for one file. Export fewer listings or leave videos out.');
  const parts = [], central = [];
  let offset = 0;
  for (const f of files) {
    const name = new TextEncoder().encode(f.name), crc = await crc32(f.blob), size = f.blob.size, at = offset;
    const common = (v, o) => { v.setUint16(o, 20, true); v.setUint16(o + 2, 0x800, true); v.setUint32(o + 6, 0x00210000, true);
      v.setUint32(o + 10, crc, true); v.setUint32(o + 14, size, true); v.setUint32(o + 18, size, true); v.setUint16(o + 22, name.length, true); };
    parts.push(rec(30, v => { v.setUint32(0, 0x04034b50, true); common(v, 4); }), name, f.blob);
    central.push(rec(46, v => { v.setUint32(0, 0x02014b50, true); v.setUint16(4, 20, true); common(v, 6); v.setUint32(42, at, true); }), name);
    offset += 30 + name.length + size;
  }
  const cd = new Blob(central);
  return new Blob([...parts, cd, rec(22, v => { v.setUint32(0, 0x06054b50, true); v.setUint16(8, files.length, true);
    v.setUint16(10, files.length, true); v.setUint32(12, cd.size, true); v.setUint32(16, offset, true); })], { type: 'application/zip' });
}

/** Returns Map name -> async () => Blob */
export async function readZip(file) {
  const bad = () => new Error('This is not a valid Sub file, or it is damaged.');
  const view = async (a, b) => new DataView(await file.slice(a, b).arrayBuffer());
  const start = Math.max(0, file.size - 65557), tail = await view(start, file.size);
  let e = tail.byteLength - 22;
  while (e >= 0 && tail.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw bad();
  const n = tail.getUint16(e + 10, true), size = tail.getUint32(e + 12, true), at = tail.getUint32(e + 16, true);
  const cd = await view(at, at + size), out = new Map();
  for (let i = 0, p = 0; i < n; i++) {
    if (p + 46 > cd.byteLength || cd.getUint32(p, true) !== 0x02014b50) throw bad();
    const method = cd.getUint16(p + 10, true), csize = cd.getUint32(p + 20, true), nl = cd.getUint16(p + 28, true);
    const skip = cd.getUint16(p + 30, true) + cd.getUint16(p + 32, true), local = cd.getUint32(p + 42, true);
    const name = new TextDecoder().decode(new Uint8Array(cd.buffer, p + 46, nl));
    out.set(name, async () => {
      const h = await view(local, local + 30), from = local + 30 + h.getUint16(26, true) + h.getUint16(28, true);
      const raw = file.slice(from, from + csize);
      if (method === 0) return raw;
      if (method === 8) return new Response(raw.stream().pipeThrough(new DecompressionStream('deflate-raw'))).blob();
      throw bad();
    });
    p += 46 + nl + skip;
  }
  return out;
}
