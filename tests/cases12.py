# 1.4.6: some countries' forms say Petrol instead of Gasoline, and have no color fields (seen on a Pakistan account).
run('await chrome.storage.local.set({updateCheckedAt:Date.now()})')
j = job({'type': 'import', 'mode': 'active'}); check('import', len(L()) >= 3, items(j))
toy = next(x for x in L() if x['d']['make'] == 'Toyota'); hon = next(x for x in L() if x['d']['make'] == 'Honda')
mock.PETROL[0] = True; mock.NOCOLOR[0] = True
n = len(mock.POSTS); j = job({'type': 'post', 'listingIds': [toy['id']]}); print(items(j))
check('Gasoline listing posts as Petrol', j['items'][0]['status'] == 'done' and len(mock.POSTS) == n + 1 and mock.POSTS[-1]['v'].get('fuel') == 'Petrol', (items(j), mock.POSTS[-1]['v'] if mock.POSTS else None))
n = len(mock.POSTS); j = job({'type': 'repost', 'listingIds': [hon['id']]}); print(items(j))
check('repost too (strict): Petrol accepted', j['items'][0]['status'] == 'done' and mock.POSTS[-1]['v'].get('fuel') == 'Petrol', items(j))
# A fuel the form does not have: Sub picks Other and the check before Next accepts it (no more "could not be set").
mock.PETROL[0] = False
run('await db.update("listings","%s",x=>{x.edits={fuel_type:"Electric"}})' % toy['id'])
n = len(mock.POSTS); j = job({'type': 'post', 'listingIds': [toy['id']]}); print(items(j))
check('missing fuel: falls back to Other and posts', j['items'][0]['status'] == 'done' and mock.POSTS[-1]['v'].get('fuel') == 'Other', items(j))
mock.NOCOLOR[0] = False
run('await db.update("listings","%s",x=>{x.edits={}})' % toy['id'])
n = len(mock.POSTS); j = job({'type': 'post', 'listingIds': [toy['id']]}); print(items(j))
check('normal form still gets Gasoline', j['items'][0]['status'] == 'done' and mock.POSTS[-1]['v'].get('fuel') == 'Gasoline', items(j))
