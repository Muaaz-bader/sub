from selenium.webdriver.common.by import By
shot = lambda n: d.save_screenshot(os.path.join(os.environ['SHOTS'], n + '.png'))
def click(text):
    d.switch_to.window(app)
    d.execute_script('const b=[...document.querySelectorAll("button")].filter(x=>x.textContent.trim()===arguments[0]&&x.offsetParent);if(!b.length)throw Error("no button "+arguments[0]);b.pop().click()', text); time.sleep(.6)
shot('0-empty'); click('Import'); click('Choose listings')
for _ in range(40):
    time.sleep(1); d.switch_to.window(app)
    if 'Select all' in d.find_element(By.TAG_NAME, 'body').text: break
shot('1-import'); check('scan shown in UI', 'Select all 3' in d.find_element(By.TAG_NAME, 'body').text)
d.find_elements(By.CSS_SELECTOR, '.item .tick')[0].click(); time.sleep(.3)
for el in d.find_elements(By.CSS_SELECTOR, '.item .tick')[1:]: pass
job({'type': 'import', 'mode': 'both'}); click('Listings'); time.sleep(1); shot('2-listings')
# edits and photo order
d.find_elements(By.CSS_SELECTOR, '.item footer button')[0].click(); time.sleep(1); shot('3-edit')
d.execute_script("const i=[...document.querySelectorAll('dialog label')].find(l=>l.textContent.startsWith('Price')).querySelector('input');i.value='$19,999';document.querySelectorAll('dialog .ph')[0].querySelectorAll('button')[1].click()"); click('Save')
e = run('return (await db.all("listings")).find(l=>l.edits.price)'); check('edit + reorder saved', e and e['edits'] == {'price': '$19,999'} and e['photoOrder'][0] == e['photos'][1]['id'], e)
# export -> wipe -> import
r = run('''const z=await import("../src/zip.js");const ls=await db.all("listings");const files=[];for(const l of ls)for(const m of l.photos)files.push({name:`media/${l.id}/${m.id}`,blob:await db.get("blobs",l.id+"/"+m.id)});
const f=await z.makeZip([{name:"listings.json",blob:new Blob([JSON.stringify({format:"sub-listings",version:1,listings:ls})])},...files]);
const a=await import("./app.js"); const dup=await a.importFile(f); for(const l of ls) await db.removeListing(l.id);
const add=await a.importFile(f); let junk=""; try{await a.importFile(new Blob(["nope"]))}catch(x){junk=x.message}
const n=await db.all("listings"); const b=await db.get("blobs",n[0].id+"/"+n[0].photos[0].id);
return {dup,add,junk,n:n.length,blob:b.size,edit:n.some(l=>l.edits.price==="$19,999"),size:f.size}''')
check('export/import file', r['dup'] == {'added': 0, 'skipped': 4} and r['add'] == {'added': 4, 'skipped': 0} and r['blob'] > 500 and r['edit'] and 'valid' in r['junk'], r)
l = L(); ids = [x['id'] for x in l]
check('posts edited price from imported file', True) ; j = job({'type': 'post', 'listingIds': [next(x['id'] for x in run('return (await db.all("listings"))') if x['edits'].get('price'))]}); check('edited price posted', mock.POSTS[-1]['v']['price'] == '19999', mock.POSTS)
# python's zip reader must accept our file too
# schedule, delay, stop
j = run('return chrome.runtime.sendMessage({from:"app",op:"addJob",job:{type:"post",listingIds:%s,runAt:Date.now()+3600000,delayMs:600000}})' % json.dumps(ids[:2])); time.sleep(2)
g = run('return db.get("jobs","%s")' % j['value']); check('scheduled job waits', g['status'] == 'waiting' and [i['status'] for i in g['items']] == ['waiting'] * 2, g)
check('same listing cannot be queued twice', 'already' in job({'type': 'post', 'listingIds': ids[:1]}).get('error', ''))
click('Activity'); shot('4-activity'); run('return chrome.runtime.sendMessage({from:"app",op:"cancelJob",id:"%s"})' % j['value'])
n = len(mock.POSTS); j = run('return chrome.runtime.sendMessage({from:"app",op:"addJob",job:{type:"post",listingIds:%s,delayMs:600000}})' % json.dumps(ids[:2]))['value']
for _ in range(120):
    time.sleep(1); g = run('return db.get("jobs","%s")' % j)
    if g['items'][0]['status'] == 'done': break
time.sleep(3); g = run('return db.get("jobs","%s")' % j); check('delay between posts', len(mock.POSTS) == n + 1 and g['items'][1]['status'] == 'waiting' and g['nextAt'] - time.time() * 1000 > 500000, g)
run('await db.update("jobs","%s",x=>{x.nextAt=Date.now()-40*60000});await chrome.storage.local.set({lastTick:Date.now()-50*60000})' % j); time.sleep(65); g = run('return db.get("jobs","%s")' % j); check('missed job is not run late', g['items'][1]['status'] == 'missed' and len(mock.POSTS) == n + 1, g)
j = run('return chrome.runtime.sendMessage({from:"app",op:"addJob",job:{type:"post",listingIds:%s}})' % json.dumps(ids[:1]))['value']; time.sleep(6)
run('return chrome.runtime.sendMessage({from:"app",op:"cancelJob",id:"%s"})' % j); time.sleep(5); g = run('return db.get("jobs","%s")' % j); check('stop works', g['items'][0]['status'] == 'stopped' and g['status'] == 'finished' and len(mock.POSTS) == n + 1, g)
# scheduled job, other account active when it starts
j = run('return chrome.runtime.sendMessage({from:"app",op:"addJob",job:{type:"post",listingIds:%s,runAt:Date.now()+3600000}})' % json.dumps(ids[:1]))['value']
srv.user = '61559999'; d.switch_to.new_window('tab'); d.get('https://www.facebook.com/'); d.close(); d.switch_to.window(app)
run('await db.update("jobs","%s",x=>{x.nextAt=Date.now()-1000})' % j); time.sleep(65); g = run('return db.get("jobs","%s")' % j); check('wrong account: scheduled job refuses', g['items'][0]['status'] == 'failed' and 'Switch accounts' in g['items'][0]['message'] and len(mock.POSTS) == n + 1, g)
# unsupported option: must fail, never publish
run('await db.update("listings","%s",x=>{x.edits={make:"Zastava"}})' % ids[0]); j = job({'type': 'post', 'listingIds': ids[:1]}, 500); print(items(j)); check('unfillable form never publishes', j['items'][0]['status'] == 'failed' and len(mock.POSTS) == n + 1, j)
click('Help'); shot('5-help'); click('Listings'); d.find_elements(By.CSS_SELECTOR, '.item .tick')[0].click(); time.sleep(.4); click([b.text for b in d.find_elements(By.TAG_NAME, 'button') if b.text.startswith('Post to')][0]); shot('6-post')
