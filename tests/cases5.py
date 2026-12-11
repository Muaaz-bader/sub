# Sub floating over Facebook, switching to a tab and back, and prices in pounds.
r = run("""const u=await import("../src/util.js");const c=u.parseCard({title:"2022 Tesla Model 3, £17,495, Active, Listed on 12/5",text:"2022 Tesla Model 3\\n£17,495\\nActive · Listed on 12/5"});return c""")
check('pound price is not in the model', r['model'] == 'Model 3' and r['price'] == '£17,495' and r['status'] == 'active', r)
run("await db.put('listings',{id:'x1',accountId:'1',accountName:'A',status:'active',details:{year:'2022',make:'Tesla',model:'Model 3, £17,495',title:'2022 Tesla Model 3, £17,495',price:'£17,495'},edits:{},photos:[]});await chrome.storage.local.remove('modelsCleaned')")
d.switch_to.new_window('tab'); d.get('https://www.facebook.com/marketplace/you/selling'); fb = d.current_window_handle; w0 = d.execute_script('return document.documentElement.clientWidth')
d.switch_to.window(app); d.execute_script('chrome.runtime.sendMessage({from:"app",op:"openIn",where:"panel"})'); time.sleep(3); d.switch_to.window(fb)
check('floats over Facebook at full width', d.execute_script('const f=document.getElementById("sub-panel");return f&&f.getBoundingClientRect().width===400') and d.execute_script('return document.documentElement.clientWidth') == w0)
d.save_screenshot(os.path.join(os.environ['SHOTS'], 'float.png'))
check('the tab version closed', app not in d.window_handles)
d.switch_to.frame('sub-panel'); t = d.find_element('tag name', 'body').text; check('shows the same saved listings', '2022 Tesla' in t and 'Open in tab' in t, t); d.switch_to.default_content()
d.refresh(); time.sleep(3); check('stays after Facebook reloads', d.execute_script('return !!document.getElementById("sub-panel")'))
d.switch_to.frame('sub-panel'); d.find_element('css selector', '.x').click(); time.sleep(1); d.switch_to.default_content(); check('close works', d.execute_script('return !document.getElementById("sub-panel")'))
d.refresh(); time.sleep(2); check('stays closed', d.execute_script('return !document.getElementById("sub-panel")'))
d.switch_to.new_window('tab'); d.get(f'chrome-extension://{ext}/ui/app.html'); time.sleep(1); app = d.current_window_handle
d.execute_script('chrome.runtime.sendMessage({from:"app",op:"openIn",where:"panel"})'); time.sleep(2); d.switch_to.window(fb); d.switch_to.frame('sub-panel')
[b for b in d.find_elements('tag name', 'button') if b.text == 'Open in tab'][0].click(); time.sleep(3); d.switch_to.default_content(); check('Open in tab hides the sidebar', d.execute_script('return !document.getElementById("sub-panel")'))
d.switch_to.new_window('tab'); d.get(f'chrome-extension://{ext}/ui/app.html'); time.sleep(1); app = d.current_window_handle
check('tab opened and choice remembered', run('return [(await chrome.tabs.query({})).filter(t=>t.url.endsWith("app.html")).length,(await chrome.storage.local.get("openIn")).openIn]') == [2, 'tab'])
d.save_screenshot(os.path.join(os.environ['SHOTS'], 'tab.png'))
