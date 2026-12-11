# Work happens in a background tab: no new window, the user's tab stays in front, and Facebook still runs at full speed.
import base64
def shot(name, w=380, h=800):
    d.switch_to.window(app)
    d.execute_cdp_cmd('Emulation.setDeviceMetricsOverride', {'width': w, 'height': h, 'deviceScaleFactor': 1, 'mobile': False})
    time.sleep(.5); open(os.path.join(os.environ['SHOTS'], name + '.png'), 'wb').write(base64.b64decode(d.execute_cdp_cmd('Page.captureScreenshot', {})['data']))
def click(text):
    d.execute_script('const b=[...document.querySelectorAll("button")].filter(x=>x.textContent.trim()===arguments[0]&&x.getClientRects().length);if(!b.length)throw Error("no button "+arguments[0]);b.pop().click()', text); time.sleep(.7)
check('icon opens the side panel', run('return [(await chrome.sidePanel.getPanelBehavior()).openPanelOnActionClick,(await chrome.sidePanel.getOptions({})).path]') == [True, 'ui/app.html'])
shot('empty')
j = run('return chrome.runtime.sendMessage({from:"app",op:"addJob",job:{type:"import",mode:"both"}})')['value']
time.sleep(7)
w = run('return (await chrome.windows.getAll({populate:true})).map(w=>w.tabs.map(t=>[t.active,t.url.slice(0,90)]))'); print(w)
check('no new window, user tab stays in front', len(w) == 1 and any(a and 'app.html' in u for a, u in w[0]) and any(not a and 'facebook' in u for a, u in w[0]), w)
v = run("""const t=(await chrome.tabs.query({url:"https://www.facebook.com/*"}))[0];return (await chrome.scripting.executeScript({target:{tabId:t.id},func:async()=>{let n=0,seen=false;const s=performance.now();
 new IntersectionObserver(e=>{seen=e[0].isIntersecting}).observe(document.querySelector('[role=main]'));
 while(performance.now()-s<1500&&n<200)await Promise.race([new Promise(r=>requestAnimationFrame(r)),new Promise(r=>setTimeout(r,1500))]),n++;
 return {vis:document.visibilityState,focus:document.hasFocus(),frames:n,seen,width:innerWidth}}}))[0].result"""); print(v)
check('background tab runs at full speed', v['vis'] == 'visible' and v['frames'] > 20 and v['seen'] and v['width'] >= 1280, v)
shot('busy')
for _ in range(120):
    time.sleep(1); g = run('return db.get("jobs","%s")' % j)
    if g['status'] == 'finished': break
check('imported in background', len(L()) == 4, g); time.sleep(1.5)
check('work tab closed, loader gone', run('return (await chrome.tabs.query({url:"https://www.facebook.com/*"})).length') == 0 and d.execute_script('return !document.getElementById("busy")'))
click('Listings'); shot('list'); d.find_elements('css selector', '.item .tick')[0].click(); time.sleep(.5); shot('picked')
click('Edit'); time.sleep(1); shot('edit'); click('Cancel'); click('Repost'); shot('dialog'); click('Cancel')
click('Import'); shot('import'); click('Activity'); shot('activity'); click('Help'); shot('help')
check('no rounded corners', d.execute_script('return [...document.querySelectorAll("*")].every(e=>getComputedStyle(e).borderRadius==="0px")'))
