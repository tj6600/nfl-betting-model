"""Backfill the NBA / NHL Parlays tab logs (daywin.py) from the boards saved in git (Thomas, 2026-12-22).

  python scripts/day_backfill.py nba|nhl [--since 2026-12-01]

For every tip-off time of a night, takes the last board/site/<sport>.html committed before it, rebuilds the window slips
from that page's own legs (games not yet started at that commit) and logs them stamped with the commit time, so the record
grades what the Parlays tab would have shown then. No Odds API credits: everything comes from the pages already saved.
Only writes logs that don't exist yet.
"""
import os, sys, json, re, argparse, subprocess
import pandas as pd
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
import daywin as DW

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
ap = argparse.ArgumentParser(); ap.add_argument('sport', choices=['nba', 'nhl']); ap.add_argument('--since', default='2026-12-01'); a = ap.parse_args()
sp = a.sport
git = lambda *x: subprocess.run(['git', *x], cwd=ROOT, check=True, capture_output=True, text=True).stdout
commits = sorted((pd.Timestamp(t).tz_convert('UTC'), h) for h, t in
                 (l.split(' ', 1) for l in git('log', '--format=%H %cI', f'--since={a.since}', '--', f'board/site/{sp}.html').splitlines()))
pages = {}


def page(h):
    if h not in pages:
        try: m = re.search(rf'id="{sp}-data">(.*?)</script>', git('show', f'{h}:board/site/{sp}.html'), re.S)
        except subprocess.CalledProcessError: m = None
        try: pages[h] = json.loads(m.group(1)) if m else None
        except ValueError: pages[h] = None
    return pages[h]


want = {}   # (day, tip) -> the last commit before it
for t, h in commits:
    D = page(h)
    if not D or not D.get('legs') or not D.get('games'): continue
    for g in D['games']:
        if g.get('start') and t < pd.Timestamp(g['start']): want[(D['day'], pd.Timestamp(g['start']))] = (t, h)
done = 0
for (day, tip), (t, h) in sorted(want.items()):
    stamp = t.strftime('%Y-%m-%dT%H%MZ')
    if os.path.exists(os.path.join(DW.DIRS[sp], 'parlays_win', f'{day}_{stamp}.json')): continue
    D = page(h)
    starts = {g['game']: g.get('start') for g in D['games']}
    live = {g for g, s in starts.items() if s and pd.Timestamp(s) > t}
    try:
        modes = DW.build(sp, [L for L in D['legs'] if L['game'] in live], {g: s for g, s in starts.items() if g in live},
                         {x['id']: x.get('pos') for x in D.get('players') or []})
    except Exception as e:
        print(f'{sp} {day} {stamp}: skipped ({e})'); continue
    if not modes: continue
    DW.log(sp, day, stamp, modes, starts); done += 1
print(f'{sp}: {done} Parlays tab logs written')
