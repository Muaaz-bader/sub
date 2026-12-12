# 1.4.1: videos show on the Edit page and always travel in the export file.
import zipfile
from selenium.webdriver.common.by import By
SHOTS = os.environ.get('SHOTS')
def click(text, drv=None):
    drv = drv or d
    drv.execute_script('const b=[...document.querySelectorAll("button")].filter(x=>x.textContent.trim()===arguments[0]&&x.offsetParent);if(!b.length)throw Error("no button "+arguments[0]);b.pop().click()', text); time.sleep(.7)
def wait(cond, sec=30):
    end = time.time() + sec
    while time.time() < end:
        v = cond()
        if v: return v
        time.sleep(1)
    return cond()
PICKER = 'const c=HTMLInputElement.prototype.click;HTMLInputElement.prototype.click=function(){if(this.type==="file"){document.getElementById("testpick")?.remove();this.id="testpick";this.hidden=true;document.body.append(this)}else c.call(this)}'
VIDEO_OK = 'return [...document.querySelectorAll("dialog .vids video")].map(v=>({ready:v.readyState,dur:v.duration,w:v.videoWidth,src:v.src.startsWith("blob:")}))'

run('await chrome.storage.local.set({updateCheckedAt:Date.now()})')
check('version', run('return chrome.runtime.getManifest().version').startswith('1.4.'))
j = job({'type': 'import', 'mode': 'active'}); check('import', len(L()) == 3, items(j))
# A real, playable 2-second video, saved the way the importer saves one.
vid = run('''const c=document.createElement("canvas");c.width=320;c.height=180;const g=c.getContext("2d");const rec=new MediaRecorder(c.captureStream(15),{mimeType:"video/webm"});const parts=[];rec.ondataavailable=e=>parts.push(e.data);
rec.start();for(let i=0;i<30;i++){g.fillStyle=`hsl(${i*12},70%,50%)`;g.fillRect(0,0,320,180);await new Promise(r=>setTimeout(r,66))}rec.stop();await new Promise(r=>rec.onstop=r);
const blob=new Blob(parts,{type:"video/webm"});const l=(await db.all("listings")).find(x=>x.details.make==="Toyota");
await db.put("blobs",blob,l.id+"/abcdef012345");await db.update("listings",l.id,x=>{x.videos=[{id:"abcdef012345",type:"video/webm",size:blob.size}]});return {id:l.id,size:blob.size}''')
check('test video made', vid['size'] > 1000, vid)
d.refresh(); time.sleep(2)
check('card counts the video', '1 video' in d.find_element(By.TAG_NAME, 'body').text)
d.execute_script('const card=[...document.querySelectorAll(".item")].find(c=>c.textContent.includes("Toyota"));card.querySelector("footer button").click()'); time.sleep(2)
v = wait(lambda: [x for x in d.execute_script(VIDEO_OK) if x['ready'] >= 1], 10) or d.execute_script(VIDEO_OK)
check('Edit page shows the video, playable', len(v) == 1 and v[0]['src'] and v[0]['w'] == 320, v)
check('Edit page still shows the 3 photos', len(d.find_elements(By.CSS_SELECTOR, 'dialog .ph img')) == 3)
if SHOTS: d.save_screenshot(os.path.join(SHOTS, '10-edit-video.png'))
click('Cancel')
d.execute_script('const card=[...document.querySelectorAll(".item")].find(c=>c.textContent.includes("Honda"));card.querySelector("footer button").click()'); time.sleep(1)
check('no Videos section without videos', not d.find_elements(By.CSS_SELECTOR, 'dialog .vids') and 'Videos' not in d.find_element(By.TAG_NAME, 'dialog').text)
click('Cancel')

dl = os.path.join(tmp, 'dl'); os.makedirs(dl)
d.execute_cdp_cmd('Browser.setDownloadBehavior', {'behavior': 'allow', 'downloadPath': dl})
click('Import'); click('Download all 3 listings')
check('no option to leave videos out', 'Include videos' not in d.find_element(By.TAG_NAME, 'dialog').text and 'photos and videos' in d.find_element(By.TAG_NAME, 'dialog').text)
click('Export')
f = wait(lambda: [x for x in os.listdir(dl) if x.endswith('.zip')], 30); path = os.path.join(dl, f[0]); zf = zipfile.ZipFile(path)
check('video is in the file', f'media/{vid["id"]}/abcdef012345' in zf.namelist() and zf.getinfo(f'media/{vid["id"]}/abcdef012345').file_size == vid['size'], zf.namelist())

d2 = webdriver.Chrome(options=o)
try:
    e2 = d2.webextension.install(path=EXT); e2 = e2['extension'] if isinstance(e2, dict) else e2
    d2.get('https://www.facebook.com/'); d2.get(f'chrome-extension://{e2}/ui/app.html'); time.sleep(2)
    d2.execute_script(PICKER); click('Open a Sub file', d2); d2.find_element(By.ID, 'testpick').send_keys(path)
    wait(lambda: 'Select all 3' in d2.find_element(By.TAG_NAME, 'body').text, 30)
    check('other PC: card counts the video', '1 video' in d2.find_element(By.TAG_NAME, 'body').text)
    d2.execute_script('const card=[...document.querySelectorAll(".item")].find(c=>c.textContent.includes("Toyota"));card.querySelector("footer button").click()'); time.sleep(2)
    v2 = wait(lambda: [x for x in d2.execute_script(VIDEO_OK) if x['ready'] >= 1], 10) or d2.execute_script(VIDEO_OK)
    check('other PC: Edit page plays the video', len(v2) == 1 and v2[0]['w'] == 320, v2)
finally: d2.quit()
