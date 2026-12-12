# 1.4.0: logs, the report, customer care, moving listings to another PC, and the update strip. Run with env CARE=1 (and SHOTS for pictures).
import base64, io, zipfile
from selenium.webdriver.common.by import By
SHOTS = os.environ.get('SHOTS')
def shot(name, w=400, h=900):
    if not SHOTS: return
    d.execute_cdp_cmd('Emulation.setDeviceMetricsOverride', {'width': w, 'height': h, 'deviceScaleFactor': 1, 'mobile': False}); time.sleep(.5)
    d.save_screenshot(os.path.join(SHOTS, name + '.png')); d.execute_cdp_cmd('Emulation.clearDeviceMetricsOverride', {})
def click(text, drv=None):
    drv = drv or d
    drv.execute_script('const b=[...document.querySelectorAll("button")].filter(x=>x.textContent.trim()===arguments[0]&&x.offsetParent);if(!b.length)throw Error("no button "+arguments[0]);b.pop().click()', text); time.sleep(.7)
body = lambda drv=None: (drv or d).find_element(By.TAG_NAME, 'body').text
logs = lambda: run('return (await db.all("logs")).map(l=>l.area+"|"+l.message)')
care = lambda: run('return (await chrome.storage.local.get("care")).care')
def wait(cond, sec=30):
    end = time.time() + sec
    while time.time() < end:
        v = cond()
        if v: return v
        time.sleep(1)
    return cond()
# File pickers are made on the fly; this keeps them in the page so Selenium can fill them.
PICKER = 'const c=HTMLInputElement.prototype.click;HTMLInputElement.prototype.click=function(){if(this.type==="file"){document.getElementById("testpick")?.remove();this.id="testpick";this.hidden=true;document.body.append(this)}else c.call(this)}'

run('await chrome.storage.local.set({updateCheckedAt:Date.now()})')   # no real update check during the test
check('version', run('return chrome.runtime.getManifest().version').startswith('1.4.'))
j = job({'type': 'import', 'mode': 'both'}); check('import for the tests', len(L()) == 4, items(j))

# ---- log ----
d.refresh(); time.sleep(2); click('Import'); click('Listings')
d.execute_script('dispatchEvent(new ErrorEvent("error",{message:"boom-test",filename:"app.js",lineno:7}));dispatchEvent(new PromiseRejectionEvent("unhandledrejection",{promise:Promise.resolve(),reason:new Error("reject-test")}))'); time.sleep(1.5)
lg = logs()
check('log: Sub start', any(x.startswith('start|Sub 1.4.') for x in lg), lg[:5])
check('log: clicks', any(x == 'ui|Click: Import' for x in lg) and any(x == 'ui|Click: Listings' for x in lg), [x for x in lg if x.startswith('ui')][-5:])
check('log: page errors', any('boom-test' in x for x in lg) and any('reject-test' in x for x in lg), [x for x in lg if 'error' in x.lower()][-5:])
check('log: job added and steps', any(x.startswith('jobs|Added Import') for x in lg) and sum(x.startswith('import|') for x in lg) > 5, [x for x in lg if x.startswith('import|')][:8])
check('log: messages from the page', any(x == 'app|Asked: addJob' for x in lg))

# ---- report ----
r = run('''const z=await import("../src/zip.js"),rp=await import("../src/report.js");const f=await z.readZip(await rp.buildReport());
const j=JSON.parse(await (await f.get("report.json")()).text());return {keys:Object.keys(j),sub:j.sub,logs:j.logs.length,listings:j.listings.length,l0:j.listings[0],acc:j.account,set:Object.keys(j.settings),raw:JSON.stringify(j).includes("61550001")}''')
check('report has everything', r['sub'].startswith('1.4.') and r['logs'] > 10 and r['listings'] == 4 and {'platform', 'storage', 'jobs', 'customerCare', 'chrome'} <= set(r['keys']), r)
check('report hides account ids', not r['raw'] and r['acc']['id'] == '...0001' and 'names' not in r['set'], (r['acc'], r['set']))

# ---- customer care ----
click('Help'); shot('6-help')
check('help shows customer care', 'Customer care' in body() and 'Download report' in body())
d.find_element(By.ID, 'care').send_keys('Posting stopped on the second car.')
d.execute_script(PICKER); click('Add pictures')
png = os.path.join(tmp, 'pic.png'); from PIL import Image; Image.new('RGB', (3000, 2000), (200, 40, 40)).save(png)
d.find_element(By.ID, 'testpick').send_keys(png); time.sleep(1)
check('picture added', '1 picture added' in body(), body()[-300:])
click('Send')
m = wait(lambda: mock.CARE and mock.CARE[-1])
c = care()
check('message sent with report and picture', m and m['text'] == 'Posting stopped on the second car.' and m['ticket'] == 1 and len(m['code']) == 12
      and [a['name'] for a in m['attachments']] == ['sub-report.zip', 'picture-1.jpg'], m and {k: v for k, v in m.items() if k != 'attachments'})
zf = zipfile.ZipFile(io.BytesIO(base64.b64decode(m['attachments'][0]['data']))); rep = json.loads(zf.read('report.json'))
check('emailed report opens in Python', rep['sub'].startswith('1.4.') and len(rep['logs']) > 20, zf.namelist())
im = Image.open(io.BytesIO(base64.b64decode(m['attachments'][1]['data']))); check('picture made smaller, JPEG', im.format == 'JPEG' and max(im.size) == 1800, (im.format, im.size))
wait(lambda: care()['messages'][0]['status'] == 'sent', 10); c = care()
check('marked sent, picture removed', c['messages'][0]['status'] == 'sent' and run('return !(await db.get("blobs",%s))' % json.dumps(c['messages'][0]['pictures'][0])), c)
time.sleep(1); check('UI shows the sent message, box emptied', 'Message 1' in body() and 'Sent' in body() and d.find_element(By.ID, 'care').get_attribute('value') == '', body()[-400:])

mock.CARE_DOWN[0] = True
d.find_element(By.ID, 'care').send_keys('No internet test'); click('Send'); time.sleep(4)
c = care(); check('no internet: kept and waiting', c['messages'][1]['status'] == 'queued' and c['messages'][1].get('error'), c['messages'][1])
check('UI says it keeps trying', 'Not sent yet, Sub keeps trying' in body())
mock.CARE_DOWN[0] = False
run('await chrome.runtime.sendMessage({from:"app",op:"careCheck"})'); time.sleep(1)
check('sent when internet is back', care()['messages'][1]['status'] == 'sent' and mock.CARE[-1]['text'] == 'No internet test' and mock.CARE[-1]['ticket'] == 2, care()['messages'][1])

click('Listings')
mock.REPLIES.extend([{'id': 'r1', 'ticket': 1, 'text': 'Thanks, we fixed it.\nUpdate Sub please.', 'at': '2026-12-12T10:00:00Z'},
                     {'id': 'x', 'ticket': 99, 'text': 'not ours', 'at': '2026-12-12T10:00:00Z'}])
run('await chrome.runtime.sendMessage({from:"app",op:"careCheck"})'); time.sleep(1.5)
c = care(); check('reply saved once, unknown ignored', c['messages'][0]['replies'][0]['text'].startswith('Thanks, we fixed it.') and c['unread'] == 1 and sum(len(x['replies']) for x in c['messages']) == 1, c)
check('Help shows reply count', 'Help (1)' in body(), body()[:200])
run('await chrome.runtime.sendMessage({from:"app",op:"careCheck"})'); check('same reply not added twice', len(care()['messages'][0]['replies']) == 1)
click('Help (1)'); time.sleep(1.5); shot('7-help-reply')
check('reply shown, then read', 'Thanks, we fixed it.' in body() and care()['unread'] == 0 and 'Help (1)' not in body())

# ---- update strip ----
run('await chrome.storage.local.set({update:"9.9.9",updateCheckedAt:Date.now()})')   # no real check during the test
wait(lambda: d.execute_script('return !!document.querySelector(".strip")'), 15); shot('8-update')
check('update strip with button and Setup link', 'Sub 9.9.9 is ready' in body() and 'Update now' in body() and 'download Setup' in body() and 'desktop' not in body().lower(), (run('return await chrome.storage.local.get(["update","updateCheckedAt"])'), [x for x in logs() if 'update' in x.lower()][-5:], d.execute_script('return document.querySelector(".strip")?.outerHTML')))
click('download Setup'); time.sleep(1)
tabs = run('return (await chrome.tabs.query({})).map(t=>t.pendingUrl||t.url)')
check('Setup link opens the latest Setup', any('releases/latest/download/Sub-Setup.zip' in (t or '') for t in tabs) or any(x == 'ui|Downloading Setup' for x in logs()), tabs)
for h_ in d.window_handles:
    if h_ != app: d.switch_to.window(h_); d.close()
d.switch_to.window(app)
run('await chrome.storage.local.set({updateClickedAt:Date.now()-4*60000})'); d.refresh(); time.sleep(2)
check('update that did not start is pointed out', d.execute_script('return !!document.querySelector(".strip .warntext")'))
run('await chrome.storage.local.set({update:"",updateClickedAt:0})')

# ---- move listings to another PC ----
dl = os.path.join(tmp, 'dl'); os.makedirs(dl)
d.execute_cdp_cmd('Browser.setDownloadBehavior', {'behavior': 'allow', 'downloadPath': dl})
run('const l=(await db.all("listings"))[0];await db.update("listings",l.id,x=>{x.edits={price:"$12,345"};x.photoOrder=[x.photos[2].id,x.photos[0].id]})')
d.refresh(); time.sleep(2); click('Import'); shot('9-import')
check('Download all is always there', 'Move listings to another PC' in body() and 'Download all 4 listings' in body())
click('Download all 4 listings'); click('Export')
f = wait(lambda: [x for x in os.listdir(dl) if x.endswith('.zip')], 30)
check('file downloaded', bool(f), os.listdir(dl))
path = os.path.join(dl, f[0]); zf = zipfile.ZipFile(path); data = json.loads(zf.read('listings.json'))
check('file has all listings and photos', len(data['listings']) == 4 and len([n for n in zf.namelist() if n.startswith('media/')]) == 12, (len(data['listings']), len(zf.namelist())))
check('log: export', any(x.startswith('ui|Exported 4 listings') for x in logs()))

d2 = webdriver.Chrome(options=o)
try:
    e2 = d2.webextension.install(path=EXT); e2 = e2['extension'] if isinstance(e2, dict) else e2
    d2.get('https://www.facebook.com/'); d2.get(f'chrome-extension://{e2}/ui/app.html'); time.sleep(2)
    check('other PC starts empty', 'No listings yet' in body(d2))
    d2.execute_script(PICKER); click('Open a Sub file', d2)
    d2.find_element(By.ID, 'testpick').send_keys(path)
    wait(lambda: 'Added 4 listings' in body(d2) or 'Select all' in body(d2), 30); shot2 = body(d2)
    r2 = d2.execute_async_script('const done=arguments[0];(async()=>{const db=await import("../src/db.js");const ls=await db.all("listings");let blobs=0;for(const l of ls)for(const p of l.photos)if(await db.get("blobs",l.id+"/"+p.id))blobs++;return {n:ls.length,blobs,edit:ls.filter(l=>l.edits.price==="$12,345").length,order:ls.filter(l=>l.photoOrder&&l.photoOrder.length===2).length}})().then(done)')
    check('other PC has the same listings, photos and edits', r2 == {'n': 4, 'blobs': 12, 'edit': 1, 'order': 1}, r2)
    check('other PC shows them', 'Select all 4' in body(d2), shot2[:300])
    n = len(mock.POSTS)
    lid = d2.execute_async_script('const done=arguments[0];import("../src/db.js").then(db=>db.all("listings")).then(ls=>done(ls.find(l=>l.edits.price==="$12,345").id))')
    r3 = d2.execute_async_script('const done=arguments[1];chrome.runtime.sendMessage({from:"app",op:"addJob",job:{type:"post",listingIds:[arguments[0]]}}).then(done)', lid)
    wait(lambda: len(mock.POSTS) > n, 240)
    check('other PC posts an imported listing', len(mock.POSTS) == n + 1 and mock.POSTS[-1]['photos'] == 2 and mock.POSTS[-1]['v']['price'] == '12345', mock.POSTS[-1:])
    d2.execute_script(PICKER); click('Import', d2); click('Open a Sub file', d2); d2.find_element(By.ID, 'testpick').send_keys(path); opened = lambda: d2.execute_async_script('const done=arguments[0];import("../src/db.js").then(db=>db.all("logs")).then(ls=>done(ls.filter(l=>l.message==="File opened").map(l=>l.extra)))')
    wait(lambda: len(opened()) == 2, 30); opened = opened()
    check('opening the same file again adds nothing', opened[-1:] == [{'added': 0, 'skipped': 4}] and d2.execute_async_script('const done=arguments[0];import("../src/db.js").then(db=>db.all("listings")).then(ls=>done(ls.length))') == 4, opened)
finally: d2.quit()

# ---- the relay script itself, with Google's services faked ----
gs = open(os.path.join(ROOT, 'support', 'customer-care.gs'), encoding='utf-8').read()
d.switch_to.new_window('tab'); d.get('https://www.facebook.com/')   # extension pages may not run code from text
r = d.execute_script('''const src=%s;const sent=[],cache={},props={};
const G={MailApp:{sendEmail:o=>sent.push(o)},Utilities:{base64Decode:s=>Array.from(atob(s),c=>c.charCodeAt(0)),newBlob:(b,t,n)=>({b,t,n})},
ContentService:{MimeType:{JSON:"j"},createTextOutput:t=>({setMimeType:()=>JSON.parse(t)})},
CacheService:{getScriptCache:()=>({get:k=>cache[k],put:(k,v)=>{cache[k]=v}})},LockService:{getScriptLock:()=>({waitLock(){},releaseLock(){}})},
PropertiesService:{getScriptProperties:()=>({getProperty:k=>props[k],setProperty:(k,v)=>{props[k]=v},getKeys:()=>Object.keys(props),deleteProperty:k=>delete props[k]})},
GmailApp:{search:()=>[{getMessages:()=>[{},{getFrom:()=>"Dev <you@example.com>",getSubject:()=>"Re: Sub customer care [Sub ABCDEFGHJK23 #1]",getPlainBody:()=>"Fixed now.\\n\\nOn Fri, Dec 12, 2026 Sub wrote:\\n> old",getId:()=>"m1",getDate:()=>new Date(0)},
{getFrom:()=>"x@evil.com",getSubject:()=>"Re: [Sub ABCDEFGHJK23 #1]",getPlainBody:()=>"spam",getId:()=>"m2",getDate:()=>new Date(0)}]}]}};
const f=new Function(...Object.keys(G),src+";return {doPost,doGet,clean}")(...Object.values(G));
const ok=f.doPost({postData:{contents:JSON.stringify({action:"send",code:"ABCDEFGHJK23",ticket:1,text:"hi",version:"1.4.0",attachments:[{name:"sub-report.zip",type:"application/zip",data:btoa("PK")}]})}});
const bad=f.doPost({postData:{contents:JSON.stringify({action:"send",code:"bad",ticket:1})}});
let lim;for(let i=0;i<10;i++)lim=f.doPost({postData:{contents:JSON.stringify({action:"send",code:"ABCDEFGHJK23",ticket:2,text:"x",attachments:[]})}});
const rep=f.doGet({parameter:{action:"replies",code:"ABCDEFGHJK23"}});
return {ok,bad,lim,subject:sent[0].subject,to:sent[0].to,att:sent[0].attachments[0].n,count:sent.length,rep}''' % json.dumps(gs))
d.close(); d.switch_to.window(app)
check('relay script: sends, refuses bad and too many', r['ok'] == {'ok': True} and not r['bad']['ok'] and not r['lim']['ok'] and r['count'] == 10
      and r['subject'] == 'Sub customer care [Sub ABCDEFGHJK23 #1]' and r['att'] == 'sub-report.zip', r)
check('relay script: replies only from the developer, without the quote', r['rep']['replies'] == [{'id': 'm1', 'ticket': 1, 'text': 'Fixed now.', 'at': '1970-01-01T00:00:00.000Z'}], r['rep'])
