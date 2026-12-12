# 1.4.2: repost deletes the old listing first, then posts it again.
run('await chrome.storage.local.set({updateCheckedAt:Date.now()})')
order = []
class Spy(list):
    def __init__(self, name, base): super().__init__(base); self.name = name
    def append(self, x): order.append(self.name); super().append(x)
mock.DELETED = Spy('delete', mock.DELETED); mock.POSTS = Spy('post', mock.POSTS)
logs = lambda: run('return (await db.all("logs")).map(l=>l.area+"|"+l.message)')

j = job({'type': 'import', 'mode': 'active'}); check('import', len(L()) == 3, items(j))
toy = next(x for x in L() if x['d']['make'] == 'Toyota'); old = toy['fb']
j = job({'type': 'repost', 'listingIds': [toy['id']]}); print(items(j))
x = next(q for q in L() if q['id'] == toy['id'])
check('repost: delete happened before post', order == ['delete', 'post'], order)
check('repost: deleted exactly the old one, posted once', list(mock.DELETED) == [old] and len(mock.POSTS) == 1 and old not in mock.LISTINGS, (list(mock.DELETED), len(mock.POSTS)))
check('repost: done, listing marked reposted', j['items'][0]['status'] == 'done' and 'deleted, then posted again' in j['items'][0]['message'] and x['s'] == 'reposted' and not x['fb'], (items(j), x['s']))
lg = logs()
check('log: what delete looked for and opened', any(f'Facebook ID {old}' in m and m.startswith('delete|Looking for') for m in lg) and any('(the right one)' in m for m in lg), [m for m in lg if m.startswith('delete|')])

# Posting fails after the old one was deleted: the listing must stay saved, ready to post again.
hon = next(q for q in L() if q['d']['make'] == 'Honda'); order.clear()
run('await db.update("listings","%s",x=>{x.edits={make:"Zastava"}})' % hon['id'])
j = job({'type': 'repost', 'listingIds': [hon['id']]}, 400); print(items(j))
y = next(q for q in L() if q['id'] == hon['id'])
check('post fails after delete: old deleted, nothing posted', order == ['delete'] and len(mock.POSTS) == 1, order)
check('post fails after delete: says so, copy saved', j['items'][0]['status'] == 'failed' and 'old listing was deleted' in j['items'][0]['message'] and 'saved in Sub' in j['items'][0]['message'], items(j))
check('post fails after delete: listing kept as Deleted, copy saved', y['s'] == 'deleted' and not y['fb'] and y['p'] == 3, y)
run('await db.update("listings","%s",x=>{x.edits={}})' % hon['id']); order.clear()
j = job({'type': 'post', 'listingIds': [hon['id']]}); check('it can be posted again afterwards', order == ['post'] and j['items'][0]['status'] == 'done', items(j))

# A listing that is not on Facebook: nothing is posted, nothing changes.
cr = next(q for q in L() if q['d'].get('model') == 'CR-V' and q['fb']); order.clear()
mock.LISTINGS.pop(cr['fb'])
j = job({'type': 'repost', 'listingIds': [cr['id']]}, 600); z = next(q for q in L() if q['id'] == cr['id'])
check('old listing not found: nothing posted, listing unchanged', order == [] and j['items'][0]['status'] == 'failed' and z['s'] == 'active' and z['fb'] == cr['fb'], (order, items(j), z['s']))
