// Pure helpers, ported from the app's Python logic.
export const sleep = ms => new Promise(r => setTimeout(r, ms));
export const norm = v => String(v ?? '').replace(/\s+/g, ' ').trim();
export const low = v => norm(v).toLowerCase();

export const FIELDS = {
  vehicle_type: 'Vehicle type', year: 'Year', make: 'Make', model: 'Model', trim: 'Trim', vin: 'VIN',
  mileage: 'Mileage', price: 'Price', body_style: 'Body style', exterior_color: 'Exterior color',
  interior_color: 'Interior color', vehicle_condition: 'Vehicle condition', fuel_type: 'Fuel type',
  transmission: 'Transmission', clean_title: 'Clean title', location: 'Location', description: 'Description',
};

export function listingId(url) {
  const text = String(url || '');
  return (text.match(/\/marketplace\/item\/(\d+)/) || text.match(/[?&]listing_id=(\d+)/) || [])[1] || '';
}

/** One unambiguous amount, or null. "$12,500" -> 12500, "100 USD 200" -> null. */
export function parseNumber(value) {
  const text = norm(String(value ?? '').normalize('NFKC').replace(/[؜‎‏‪-‮⁦-⁩]/g, ''));
  const first = text.search(/\d/);
  if (first < 0) return null;
  const body = text.slice(first).match(/^[\d., ']*\d/)[0];
  if (/\d/.test(text.slice(first + body.length))) return null;
  if (/-/.test(text.slice(0, first))) return null;
  const grouped = /^\d{1,3}(?:([, '.])\d{3})(?:\1\d{3})*$/;
  let m;
  if (/^\d+$/.test(body)) return Number(body);
  if ((m = body.match(grouped)) && (m[1] !== '.' || body.split('.').length > 2)) return Number(body.replace(/[^\d]/g, ''));
  if ((m = body.match(/^(.*)([.,])(\d+)$/))) {
    const whole = m[1].includes(m[2]) ? null : /^\d+$/.test(m[1]) ? m[1] : grouped.test(m[1]) ? m[1].replace(/[^\d]/g, '') : null;
    return whole === null ? null : Number(whole + '.' + m[3]);
  }
  return null;
}

export function cleanTitle(value) {
  let t = norm(value).split(/\s+[·•|]\s+/)[0];
  t = t.split(/,\s*(?=(?:MAD|USD|CAD|PKR|GBP|EUR|[$£€]|Active\b|Sold\b|Pending\b|Available\b|Listed\s+on\b|\d[\d,.]*\s+clicks?\b))/i)[0];
  return t.replace(/^[ ,]+|[ ,]+$/g, '');
}

/** Card badge only; never an action such as "Mark as sold". */
export function cardStatus(card) {
  const lines = String(card.text || '').split('\n').map(low);
  for (const s of ['sold', 'pending', 'active', 'available'])
    if (lines.some(l => new RegExp(`^${s}(?:$|\\s*[·•|–—-]\\s*|\\s+on\\s+)`).test(l))) return s;
  return '';
}

export function parseCard(card) {
  const combined = [card.title, card.text].filter(Boolean).join('\n');
  const lines = combined.split('\n').map(norm).filter(Boolean);
  const line = cleanTitle(lines.find(l => /^(19|20)\d{2}\s+/.test(l)) || lines.join(' '));
  let year = '', make = '', model = '';
  const m = line.match(/\b((?:19|20)\d{2})\s+([^\n|]+)/);
  if (m) {
    const words = norm(m[2]).split(' ');
    year = m[1];
    const two = low(words.slice(0, 2).join(' '));
    const n = words.length > 1 && ['land rover', 'alfa romeo', 'aston martin', 'rolls royce', 'mercedes benz'].includes(two) ? 2 : 1;
    make = words.slice(0, n).join(' ');
    model = words.slice(n).join(' ');
  }
  const price = (combined.match(/(?:(?:MAD|USD|CAD|PKR|GBP|EUR|Rs\.?)\s*\$?\s*|[$£€]\s*)[\d,]*\d(?:\.\d{1,2})?/i) || [''])[0];
  const listed = (combined.match(/\bListed\s+on\s+([^\n|·,]+)/i) || ['', ''])[1];
  const clicks = [...new Set([...combined.matchAll(/([\d,.]+)\s*([kKmM]?)\s+clicks?\s+on\s+(?:the\s+)?listing\b/gi)]
    .map(x => Math.round(Number(x[1].replace(/,/g, '')) * ({ k: 1e3, m: 1e6 }[x[2].toLowerCase()] || 1))))];
  return { title: [year, make, model].filter(Boolean).join(' ') || line, year, make, model, price: norm(price),
    listedDate: norm(listed), clicks: clicks.length === 1 ? clicks[0] : null, fbId: listingId(card.href),
    status: cardStatus(card), image: (card.images || []).find(u => u.startsWith('https://')) || '' };
}

/** Cards usually have no link, so identify each by vehicle + price + its position among identical cards. */
export function keyedCards(cards) {
  let rows = cards.filter(c => c.source === 'row');
  if (!rows.length) {
    const seen = new Set();
    rows = cards.filter(c => { const p = parseCard(c), k = p.fbId || low(p.title); return k && !seen.has(k) && seen.add(k); });
  }
  const count = {}, out = [];
  for (const c of rows) {
    const p = parseCard(c);
    // A title Sub cannot split is still a listing; the edit form has its real details.
    if (!p.year || !p.make) p.title = cleanTitle(c.title || String(c.text || '').split('\n').find(norm));
    if (!p.title) continue;
    const base = (p.year && p.make ? [p.year, p.make, p.model].map(low).join('|') : low(p.title)) + '|' + p.price.replace(/\D/g, '');
    count[base] = (count[base] || 0) + 1;
    out.push({ ...p, index: c.index, key: `${base}#${count[base]}` });
  }
  return out;
}

const key = v => low(v).replace(/[^a-z0-9]+/g, ' ').trim();
export function sameVehicle(a, b) {
  const [x, y] = [a, b].map(v => [key(v.year), key(v.make), key(v.model)]);
  if (![...x, ...y].every(Boolean) || x[0] !== y[0] || x[1] !== y[1]) return false;
  return x[2] === y[2] || x[2].startsWith(y[2]) || y[2].startsWith(x[2]);
}

export const effective = l => ({ ...l.details, ...(l.edits || {}) });
export const orderedPhotos = l => {
  const by = new Map((l.photos || []).map(p => [p.id, p]));
  return l.photoOrder ? l.photoOrder.map(id => by.get(id)).filter(Boolean) : [...by.values()];
};
export const titleOf = l => { const d = effective(l); return norm([d.year, d.make, d.model].filter(Boolean).join(' ')) || norm(d.title) || 'Untitled listing'; };

/** What must be filled before this listing can be posted (same rules as the app). */
export function problems(l) {
  const d = effective(l), out = [];
  const car = !/^(other|motorcycle(\/bike)?|motorbike|bike|power sport|boat|trailer|motorhome\/caravan|commercial\/industrial)$/.test(low(d.vehicle_type));
  for (const f of ['vehicle_type', 'year', 'make', 'model', 'mileage', 'price', 'exterior_color', 'interior_color'])
    if (!norm(d[f])) out.push(FIELDS[f]);
  if (car && !norm(d.body_style)) out.push(FIELDS.body_style);
  if (norm(d.mileage) && !((parseNumber(d.mileage) ?? 0) > 300)) out.push('Mileage must be over 300');
  if (norm(d.price) && parseNumber(d.price) === null) out.push('Price is not a clear number');
  if (!orderedPhotos(l).length) out.push('At least one photo');
  return out;
}

const COLORS = ['Black', 'Blue', 'Brown', 'Gold', 'Green', 'Gray', 'Pink', 'Purple', 'Red', 'Silver', 'Orange', 'White', 'Yellow',
  'Charcoal', 'Off white', 'Tan', 'Beige', 'Burgundy', 'Turquoise'];
const ALIASES = [['Off white', 'off white,offwhite,ivory,cream,pearl'], ['Charcoal', 'charcoal,graphite,gunmetal,slate'],
  ['Burgundy', 'burgundy,maroon,wine'], ['Turquoise', 'turquoise,teal,aqua,cyan'], ['Beige', 'beige,sand,khaki'], ['Tan', 'tan,camel'],
  ['Gray', 'gray,grey'], ['Silver', 'silver,aluminum,aluminium'], ['Gold', 'gold,champagne'], ['Orange', 'orange'], ['Purple', 'purple,violet'],
  ['Pink', 'pink'], ['Brown', 'brown,bronze,copper'], ['Green', 'green,olive'], ['Blue', 'blue,navy,cobalt'], ['Red', 'red,scarlet,crimson'],
  ['Yellow', 'yellow'], ['White', 'white,snow'], ['Black', 'black,midnight']];
export function closestColor(value) {
  const n = low(value).replace(/[^a-z0-9]+/g, ' ').trim();
  if (!n) return '';
  const exact = COLORS.find(c => c.toLowerCase() === n);
  if (exact) return exact;
  let best = null;
  ALIASES.forEach(([color, names], i) => names.split(',').forEach(name => {
    const at = ` ${n} `.indexOf(` ${name} `);
    if (at >= 0 && (!best || at < best[0] || (at === best[0] && i < best[1]))) best = [at, i, color];
  }));
  return best ? best[2] : 'Gray';
}

export function postData(l) {
  const d = {};
  for (const [k, v] of Object.entries(effective(l))) if (typeof v === 'string') d[k] = /^(none|null|nan)$/i.test(v.trim()) ? '' : v.trim();
  const type = low(d.vehicle_type);
  d.vehicle_type = /^(other|motorcycle(\/bike)?|motorbike|bike)$/.test(type) ? 'Other'
    : /^(power sport|boat|trailer|motorhome\/caravan|commercial\/industrial)$/.test(type) ? d.vehicle_type : 'Car';
  d.transmission = low(d.transmission).startsWith('manual') ? 'Manual transmission' : 'Automatic transmission';
  const fuel = low(d.fuel_type).replace(/-/g, ' ');
  d.fuel_type = { gas: 'Gasoline', gasoline: 'Gasoline', diesal: 'Diesel', diesel: 'Diesel', electric: 'Electric', petrol: 'Petrol',
    hybrid: 'Hybrid', flex: 'Flex', 'flex fuel': 'Flex', 'plug in hybrid': 'Plug-in hybrid', other: 'Other' }[fuel] || d.fuel_type || 'Other';
  for (const k of ['exterior_color', 'interior_color']) d[k] = closestColor(d[k]);
  for (const k of ['price', 'mileage']) d[k] = String(parseNumber(d[k]) ?? '');
  return d;
}
