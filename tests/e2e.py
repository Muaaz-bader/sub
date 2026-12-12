import sys, time, json, os, subprocess, tempfile
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import mock
from selenium import webdriver
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
tmp = tempfile.mkdtemp(); cert, key = tmp + '/c.pem', tmp + '/k.pem'
subprocess.run(['openssl', 'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', cert, '-days', '2', '-subj', '//CN=localhost'], check=True, capture_output=True)
srv = mock.start(cert, key)
o = webdriver.ChromeOptions()
o.enable_bidi = True; o.enable_webextensions = True
for a in ('--host-resolver-rules=MAP *.facebook.com 127.0.0.1:8443,MAP *.fbcdn.net 127.0.0.1:8443', '--ignore-certificate-errors', '--window-size=1300,950'): o.add_argument(a)
o.set_capability('acceptInsecureCerts', True)
d = webdriver.Chrome(options=o); d.set_script_timeout(60)
try:
    EXT = os.path.join(ROOT, 'extension')
    if os.environ.get('CARE'):   # customer care talks to the mock instead of Google
        import shutil; EXT = shutil.copytree(EXT, os.path.join(tmp, 'extension'))
        c = os.path.join(EXT, 'src', 'config.js'); import re; t = re.sub(r"SUPPORT_URL = '[^']*'", "SUPPORT_URL = 'https://www.facebook.com/care-relay'", open(c, encoding='utf-8').read()); open(c, 'w', encoding='utf-8').write(t)
    ext = d.webextension.install(path=EXT); ext = ext['extension'] if isinstance(ext, dict) else ext
    d.get('https://www.facebook.com/')
    d.get(f'chrome-extension://{ext}/ui/app.html'); time.sleep(2); app = d.current_window_handle
    js = lambda code: d.execute_async_script('const done=arguments[arguments.length-1];(async()=>{const db=await import("../src/db.js");' + code + '})().then(v=>done({v}),e=>done({e:e.message}))')
    def run(code):
        r = js(code)
        if 'e' in r: raise Exception(r['e'])
        return r.get('v')
    def job(spec, wait=240):
        r = run('return chrome.runtime.sendMessage({from:"app",op:"addJob",job:%s})' % json.dumps(spec))
        if r.get('error'): return {'error': r['error']}
        end = time.time() + wait
        while time.time() < end:
            time.sleep(1); d.switch_to.window(app)
            j = run('return db.get("jobs",%s)' % json.dumps(r['value']))
            if j['status'] == 'finished': return j
        raise Exception('timeout ' + json.dumps(j))
    items = lambda j: j.get('error') or [(i['title'], i['status'], i['message']) for i in j['items']] + j.get('problems', [])
    L = lambda: run('return (await db.all("listings")).map(l=>({id:l.id,fb:l.fbId,s:l.status,d:l.details,p:l.photos.length,n:l.notes,posts:l.posts}))')
    def check(name, ok, extra=''): print(('PASS ' if ok else 'FAIL ') + name, extra if not ok else '', flush=True)
    exec(open(os.path.join(ROOT, 'tests', sys.argv[1] if len(sys.argv) > 1 else 'cases.py'), encoding='utf-8').read())
except Exception as e:
    import traceback; traceback.print_exc()
    try: d.switch_to.window(app); print(json.dumps(run('return (await db.all("logs")).slice(-12)'), indent=0)[:3000])
    except Exception as x: print(x)
finally: d.quit()
