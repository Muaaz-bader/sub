# 1.4.5: listings opened from a Sub file show "Not posted", not the old account's status. Posting makes them Active.
run('await chrome.storage.local.set({updateCheckedAt:Date.now()})')
j = job({'type': 'import', 'mode': 'both'}); N = len(L()); check('import', N >= 4, items(j))
r = run('''const z=await import("../src/zip.js");const ls=await db.all("listings");const files=[];for(const l of ls)for(const m of l.photos)files.push({name:`media/${l.id}/${m.id}`,blob:await db.get("blobs",l.id+"/"+m.id)});
const f=await z.makeZip([{name:"listings.json",blob:new Blob([JSON.stringify({format:"sub-listings",version:1,listings:ls})])},...files]);
for(const l of ls) await db.removeListing(l.id); const a=await import("./app.js"); return a.importFile(f)''')
check('file opened', r == {'added': N, 'skipped': 0}, r)
l = L(); full = run('return db.all("listings")')
check('all say Not posted, no old account, ID or posts', all(x['s'] == 'notposted' and not x['fb'] and not x['posts'] for x in l) and all(x['accountId'] == '' and x['accountName'] == 'From a file' for x in full), [(x['s'], x['fb']) for x in l])
mock.LISTINGS.clear()   # the new account has nothing on Facebook yet
toy = next(x for x in l if x['d']['make'] == 'Toyota')
j = job({'type': 'post', 'listingIds': [toy['id']]}); print(items(j))
x = run('return db.get("listings","%s")' % toy['id'])
check('posted: now Active on this account', j['items'][0]['status'] == 'done' and x['status'] == 'active' and x['accountId'] and x['accountName'] != 'From a file' and x['awaitingId'], x and (x['status'], x['accountName']))
j = job({'type': 'import', 'mode': 'active'}); x = run('return db.get("listings","%s")' % toy['id'])
check('next import links it to its Facebook ID, no duplicate', x['fbId'] and not x['awaitingId'] and x['status'] == 'active' and len(L()) == N, (x['fbId'], len(L())))
check('the rest still say Not posted', sum(q['s'] == 'notposted' for q in L()) == N - 1, [q['s'] for q in L()])
