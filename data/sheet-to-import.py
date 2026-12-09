import json, base64, datetime
rows = json.load(open('/tmp/restore/sheet.json'))['values']
dates = [datetime.datetime.strptime(d, '%m/%d/%y').date().isoformat() for d in rows[0][1:]]
block_ids = ['morning','ufli','snack','recess','emerge','lunch','recesspm','readaloud','math','snackpm','quiet','science','specialists','choice']
block_rows = rows[1:15]
assert [r[0] for r in block_rows] == ['Morning Meeting','UFLI','Snack','Recess','Emerge!','Lunch','Recess','Read Aloud','Math/Art','Snack','Quiet Time','Science/Social Studies','Specialists','Choice Time']
home = next(r for r in rows if r and r[0] == 'Home Activities')
exercise = next(r for r in rows if r and r[0].startswith('exercise log'))
screen = next(r for r in rows if r and r[0].startswith('Screentime'))
cell = lambda r, i: (r[i + 1] if i + 1 < len(r) else '').strip()
now = '2026-12-09T06:30:00.000Z'   # one stamp for the whole restore; anything typed in the app later is newer and wins
entries = {}
for i, ds in enumerate(dates):
    notes = {bid: cell(r, i) for bid, r in zip(block_ids, block_rows)}
    skipped = {b for b, v in notes.items() if v.lower() in ('skip', 'skip - early release')}
    school = len(skipped) < len(block_ids)          # a day where every block says "skip" is a non-school day
    blocks = {b: v.replace('\n', ' ') for b, v in notes.items() if v and b not in skipped}
    e = {'school': school, 'blocks': blocks, 'homeBlocks': {}, 'home': cell(home, i).replace('\n', '; '), 'activities': [], 'vars': {}, 'weather': None, 'reviews': {}, 'ai': {}, '_u': now}
    if cell(exercise, i): e['vars']['exercise'] = float(cell(exercise, i))
    if cell(screen, i): e['vars']['screen'] = float(cell(screen, i))
    entries[ds] = e
payload = {'entries': entries}
out = {'app': 'Behavior Log', 'version': '0.8.0', 'schema': 2, 'encrypted': False, 'data': base64.b64encode(json.dumps(payload).encode()).decode()}
json.dump(out, open('/tmp/restore/restore-nov-dec.json', 'w'))
print(len(entries), 'days;', sum(1 for e in entries.values() if e['school']), 'school days; notes:', sum(len(e['blocks']) for e in entries.values()))
for ds, e in entries.items(): print(ds, 'S' if e['school'] else '-', len(e['blocks']), '|', e['home'][:40], e['vars'])
