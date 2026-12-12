# 1.4.4: Facebook's "Sorry, something went wrong" page is not the end of the list.
run('await chrome.storage.local.set({updateCheckedAt:Date.now()})')
logs = lambda: run('return (await db.all("logs")).map(l=>l.area+"|"+l.message)')
mock.LISTINGS['100000020'] = dict(mock.BASE, year='2021', make='Kia', model='Soul', price='$11,000', sold=0)
mock.LISTINGS['100000021'] = dict(mock.BASE, year='2016', make='Mazda', model='CX-5', price='$12,000', sold=0)   # 5 active, 1 sold

mock.BROKEN[0] = 2
j = job({'type': 'import', 'mode': 'active'}, 600); print(items(j))
check('error page twice: waits, reloads, imports all 5', len(L()) == 5 and j['items'][0]['status'] == 'done', (len(L()), items(j)))
check('log says Facebook showed the error', sum('Sorry, something went wrong' in m for m in logs()) >= 1, [m for m in logs() if m.startswith('import|')][-6:])

for x in L(): run('await db.removeListing("%s")' % x['id'])
mock.BROKEN[0] = 99
j = job({'type': 'import', 'mode': 'active'}, 900); print(items(j))
check('Facebook keeps failing: job fails and says so, not "done"', j['items'][0]['status'] == 'failed' and 'Sorry, something went wrong' in j['items'][0]['message'] and 'import again' in j['items'][0]['message'], items(j))
mock.BROKEN[0] = 0

j = job({'type': 'import', 'mode': 'active'}); check('works again once Facebook is fine', len(L()) == 5, items(j))
toy = next(x for x in L() if x['d']['make'] == 'Toyota'); mock.DELETED.clear(); mock.BROKEN[0] = 2
j = job({'type': 'delete', 'listingIds': [toy['id']]}, 600); print(items(j))
check('delete waits out the error page and deletes the right one', list(mock.DELETED) == [toy['fb']] and j['items'][0]['status'] == 'done', (list(mock.DELETED), items(j)))
mock.BROKEN[0] = 0
