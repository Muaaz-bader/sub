job({'type': 'import', 'mode': 'active', 'keys': ['2020|toyota|rav4 xle|21500#1']}); r = L()[0]
a = run('return chrome.runtime.sendMessage({from:"app",op:"addJob",job:%s})' % json.dumps({'type': 'repost', 'listingIds': [r['id']]}))
for k in range(4):
    time.sleep(25)
    for w in d.window_handles:
        d.switch_to.window(w)
        if 'create' in d.current_url:
            print(d.execute_script("return [[...document.querySelectorAll('[data-k]')].map(x=>x.dataset.k+'='+(x.value??x.textContent)),document.querySelector('[role=button]').outerHTML,document.querySelector('#f').files.length, document.activeElement.outerHTML.slice(0,100), !!document.querySelector('#lb'), document.visibilityState]"))
    d.switch_to.window(app); print(run('return (await db.all("logs")).slice(-3).map(l=>l.message+JSON.stringify(l.extra||""))'))
