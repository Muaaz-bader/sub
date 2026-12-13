"""A tiny stand-in for Facebook Marketplace, for testing Sub without touching real accounts."""
import io, json, ssl, threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlsplit, parse_qs, unquote
from PIL import Image

LISTINGS = {}
POSTS, DELETED = [], []
CARE, REPLIES, CARE_DOWN = [], [], [False]   # the customer care web app
NOCOLOR = [False]
PETROL = [False]   # this account's form says Petrol, not Gasoline (e.g. a Pakistan account)   # this account's form has no Exterior/Interior color fields
BROKEN = [0]   # this many Selling page loads show 2 cards, then Facebook's error page
FILES = {}
BASE = dict(vehicle_type='Car/Truck', mileage='54000', body_style='SUV', exterior='Black', interior='Tan', condition='Excellent',
            fuel='Gasoline', transmission='Automatic transmission', description='Great car.\nOne owner & clean.', location='Dallas, Texas')
def reset():
    LISTINGS.clear(); POSTS.clear(); DELETED.clear()
    for i, (y, mk, md, p, sold) in enumerate([('2020', 'Toyota', 'RAV4 XLE', '$21,500', 0), ('2018', 'Honda', 'CR-V', '$15,000', 0),
            ('2018', 'Honda', 'CR-V', '$15,000', 0), ('2015', 'Ford', 'Focus', '$7,000', 1)]):
        LISTINGS[str(100000000 + i)] = dict(BASE, year=y, make=mk, model=md, price=p, sold=sold)
reset()

JS = r'''
const $=q=>document.querySelector(q);
function menu(el,opts){ if($('#lb')){$('#lb').remove();return} const lb=document.createElement('div');lb.id='lb';lb.setAttribute('role','listbox');
 lb.style='background:#eee;max-height:150px;overflow:auto;position:absolute;z-index:9';
 for(const o of opts){const d=document.createElement('div');d.setAttribute('role','option');d.tabIndex=0;d.innerHTML='<span>'+o+'</span>';d.onclick=e=>{e.stopPropagation();el.querySelector('.v').textContent=o;lb.remove()};lb.append(d)}
 el.after(lb)}
let typed='';
document.addEventListener('keydown',e=>{const lb=$('#lb'); if(!lb)return; if(e.key==='Enter'){const o=[...lb.children].find(x=>x.textContent.toLowerCase()===typed.toLowerCase()); if(o)o.click(); typed=''} else if(e.key==='Escape'){lb.remove();typed=''} else if(e.key.length===1) typed+=e.key});
'''
def form(v, title):
    opts = {'Vehicle type': ['Car/Truck', 'Motorcycle', 'Other'], 'Year': [str(y) for y in range(2026, 2000, -1)], 'Make': ['Toyota', 'Honda', 'Ford'],
            'Body style': ['Coupe', 'SUV', 'Sedan', 'Other'], 'Exterior color': ['Black', 'Gray', 'Red', 'Tan'], 'Interior color': ['Black', 'Gray', 'Tan'],
            'Vehicle condition': ['Excellent', 'Very good', 'Good'], 'Fuel type': ['Diesel', 'Electric', 'Petrol', 'Other'] if PETROL[0] else ['Gasoline', 'Diesel', 'Other'], 'Transmission': ['Automatic transmission', 'Manual transmission']}
    combo = lambda l, k: f'<p><label role="combobox" tabindex="0" onclick=\'menu(this,{json.dumps(opts[l])})\'><span>{l}</span><span class="v" data-k="{k}">{v.get(k, "")}</span></label></p>'
    inp = lambda l, k: f'<p><label><span>{l}</span><input data-k="{k}" value="{v.get(k, "")}"></label></p>'
    return f'''<div role="main"><h1>{title}</h1><input type="file" multiple accept="image/*" id="f">
{combo('Vehicle type', 'vehicle_type')}{combo('Year', 'year')}{combo('Make', 'make')}{inp('Model', 'model')}{inp('Mileage', 'mileage')}{inp('Price', 'price')}
{combo('Body style', 'body_style')}{'' if NOCOLOR[0] else combo('Exterior color', 'exterior') + combo('Interior color', 'interior')}
<p><label><input type="checkbox" aria-label="This vehicle has a clean title.">This vehicle has a clean title.</label></p>
{combo('Vehicle condition', 'condition')}{combo('Fuel type', 'fuel')}{combo('Transmission', 'transmission')}{inp('Location', 'location')}
<p><label><span>Description</span><textarea data-k="description">{v.get('description', '')}</textarea></label></p>
<div role="button" aria-label="Next" id="n" aria-disabled="true">Next</div></div>'''

class H(BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def out(self, body, kind='text/html; charset=utf-8'):
        body = body if isinstance(body, bytes) else body.encode()
        self.send_response(200); self.send_header('Content-Type', kind); self.send_header('Content-Length', str(len(body)))
        self.send_header('Set-Cookie', 'c_user=%s; Path=/; Secure' % self.server.user) if 'fbcdn' not in self.headers['Host'] else None
        self.end_headers(); self.wfile.write(body)
    def do_POST(self):
        data = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
        if self.path == '/care-relay':
            if CARE_DOWN[0]: self.send_response(503); self.send_header('Content-Length', '0'); self.end_headers(); return
            CARE.append(data); return self.out('{"ok":true}', 'application/json')
        if self.path == '/del': LISTINGS.pop(data['id'], None); DELETED.append(data['id'])
        else:
            POSTS.append(data)
            v = data['v']; LISTINGS[str(200000000 + len(POSTS))] = dict(v, price='$' + v['price'], sold=0)
        self.out('{}', 'application/json')
    def do_GET(self):
        u = urlsplit(self.path); q = parse_qs(unquote(u.query)); page = lambda b: self.out(f'<!doctype html><script>{JS}</script><body>{b}')
        if 'fbcdn' in self.headers['Host']:
            b = io.BytesIO(); n = int(''.join(c for c in u.path if c.isdigit())[-4:]); Image.new('RGB', (640, 480), (n % 255, 90, 150)).save(b, 'JPEG'); return self.out(b.getvalue(), 'image/jpeg')
        if u.path == '/care-relay': return self.out(json.dumps({'ok': True, 'replies': REPLIES}), 'application/json')
        if u.path.startswith('/test-file/'): return self.out(open(FILES[u.path], 'rb').read(), 'application/zip')
        if u.path == '/marketplace/you/selling':
            st = q.get('status[0]', [''])[0]; rows = ''
            for i, l in reversed(LISTINGS.items()):
                if (st == 'IN_STOCK' and (l['sold'] or l.get('pending'))) or (st == 'OUT_OF_STOCK' and not l['sold']): continue
                t = l.get('title') or f"{l['year']} {l['make']} {l['model']}"
                img = '' if l.get('noimg') else f'<img width=80 src="https://scontent.fbcdn.net/{i}.jpg">'
                rows += f'''<div class="r" data-t="{t.lower()}" style="border:1px solid;min-height:260px"><input type="checkbox" aria-label="Select Listing">{img}
<div role="button" aria-label="{t}" onclick="op('{i}','{t}')">{t}</div><div>{l['price']}</div><div>{'Sold' if l['sold'] else 'Pending' if l.get('pending') else 'Active'}</div><div>Listed on 12/1</div><div>12 clicks on listing</div><div role="button" aria-label="More options for {t}">...</div></div>'''
            if BROKEN[0] > 0:
                BROKEN[0] -= 1
                cut = [m for m in range(len(rows)) if rows.startswith('<div class="r"', m)]
                rows = (rows[:cut[2]] if len(cut) > 2 else rows) + '<div><span>Sorry, something went wrong.</span></div>'
            return page(f'''<div role="main"><h1>Your listings</h1><input placeholder="Search your listings" id="s"><div role="button" aria-label="Manage listings">Manage</div>{rows}</div>
<script>document.querySelector('#s').onkeydown=e=>{{if(e.key==='Enter')document.querySelectorAll('.r').forEach(r=>r.hidden=!r.dataset.t.includes(e.target.value.toLowerCase()))}};
function op(i,t){{setTimeout(()=>{{const d=document.createElement('div');d.setAttribute('role','dialog');d.style='position:fixed;inset:60px;background:#fff;z-index:9';d.innerHTML='<h1>'+t+'</h1><a href="/marketplace/edit/?listing_id='+i+'" aria-label="Edit listing">Edit</a><div role="button" aria-label="Delete Marketplace Listing">Delete listing</div>';
d.querySelector('[role=button]').onclick=()=>{{const c=document.createElement('div');c.setAttribute('role','dialog');c.style='position:fixed;inset:120px;background:#ddd;z-index:10';c.innerHTML='<div role="button" aria-label="Delete"><span>Delete</span></div>';
c.firstChild.onclick=()=>{{fetch('/del',{{method:'POST',body:JSON.stringify({{id:i}})}});c.remove();d.remove()}};document.body.append(c)}};document.body.append(d)}},400)}}</script>''')
        if u.path.startswith('/marketplace/item/'):
            i = u.path.split('/')[3]; l = LISTINGS[i]
            ims = ''.join(f'<div role="button" aria-label="View photo {k}"><img alt="Product photo of car" width=60 src="https://scontent.fbcdn.net/{i}_{k}00{k}_{k}_n.jpg"></div>' for k in (1, 2, 3))
            return page(f'<div role="main"><h1>{l["year"]} {l["make"]} {l["model"]}</h1><div><img alt="Product photo of car" width=60 src="https://scontent.fbcdn.net/{i}_1001_1_n.jpg">{ims}</div></div>')
        if u.path == '/marketplace/edit/': return page(form(LISTINGS[q['listing_id'][0]], 'Edit listing'))
        if u.path == '/marketplace/create/vehicle':
            return page(form({}, 'New listing') + '''<script>
const n=document.querySelector('#n');setInterval(()=>{const ok=document.querySelector('#f').files.length&&[...document.querySelectorAll('.v')].every(x=>x.textContent)&&[...document.querySelectorAll('input[data-k]:not([data-k=location])')].every(x=>x.value);ok?n.removeAttribute('aria-disabled'):n.setAttribute('aria-disabled','true')},200);
n.onclick=()=>{if(n.getAttribute('aria-disabled'))return;n.id='p';n.setAttribute('aria-label','Publish');n.textContent='Publish';n.onclick=async()=>{const v={};document.querySelectorAll('[data-k]').forEach(x=>v[x.dataset.k]=x.value??x.textContent);
await fetch('/pub',{method:'POST',body:JSON.stringify({v,photos:document.querySelector('#f').files.length,sizes:[...document.querySelector('#f').files].map(f=>f.size),clean:document.querySelector('[type=checkbox]').checked})});location.href='/marketplace/you/selling'}}</script>''')
        page('<div role="main">Home</div>')

def start(cert, key, port=8443):
    s = ThreadingHTTPServer(('127.0.0.1', port), H); s.user = '61550001'
    c = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER); c.load_cert_chain(cert, key); s.socket = c.wrap_socket(s.socket, server_side=True)
    threading.Thread(target=s.serve_forever, daemon=True).start(); return s
