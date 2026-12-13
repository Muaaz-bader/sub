# 1.4.5: some accounts' forms have no Exterior/Interior color fields. Fill them when there, skip them when not.
run('await chrome.storage.local.set({updateCheckedAt:Date.now()})')
logs = lambda: run('return (await db.all("logs")).map(l=>l.area+"|"+l.message)')

# An account without color fields: import has no colors, post and repost still work.
mock.NOCOLOR[0] = True
j = job({'type': 'import', 'mode': 'active'}); check('import without color fields', len(L()) == 3, items(j))
toy = next(x for x in L() if x['d']['make'] == 'Toyota'); hon = next(x for x in L() if x['d']['make'] == 'Honda')
check('imported listing has no colors and nothing is missing', not toy['d'].get('exterior_color') and not run('const u=await import("../src/util.js");return u.problems(await db.get("listings","%s"))' % toy['id']), toy['d'])
n = len(mock.POSTS); j = job({'type': 'post', 'listingIds': [toy['id']]}); print(items(j))
check('post: colors skipped, posted', j['items'][0]['status'] == 'done' and len(mock.POSTS) == n + 1, items(j))
check('log says colors skipped', any('Exterior color skipped' in m for m in logs()) and any('Interior color skipped' in m for m in logs()), logs()[-10:])
n = len(mock.POSTS); j = job({'type': 'repost', 'listingIds': [hon['id']]}); print(items(j))
check('repost: colors skipped, posted', j['items'][0]['status'] == 'done' and len(mock.POSTS) == n + 1, items(j))

# An account with color fields: colors are filled as before.
mock.NOCOLOR[0] = False
run('await db.update("listings","%s",x=>{x.edits={exterior_color:"Red",interior_color:"Gray"}})' % toy['id'])
n = len(mock.POSTS); j = job({'type': 'post', 'listingIds': [toy['id']]}); print(items(j))
check('colors filled when the fields are there', j['items'][0]['status'] == 'done' and mock.POSTS[-1]['v'].get('exterior') == 'Red' and mock.POSTS[-1]['v'].get('interior') == 'Gray', mock.POSTS[-1]['v'])

# Fields are there but the listing has no colors: fail clearly, never publish without them.
h2 = next(x for x in L() if x['d']['make'] == 'Honda' and x['id'] != hon['id'])
n = len(mock.POSTS); j = job({'type': 'post', 'listingIds': [h2['id']]}, 400); print(items(j))
check('fields there, no colors: fails with a clear message', j['items'][0]['status'] == 'failed' and 'Exterior color' in j['items'][0]['message'] and 'Edit page' in j['items'][0]['message'] and len(mock.POSTS) == n, items(j))
