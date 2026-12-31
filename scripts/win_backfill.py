"""Backfill the Parlays tab's logs (nflmodel/winrec.py) from the NFL boards saved in git (Thomas, 2026-12-19).

  python scripts/win_backfill.py [--since 2026-11-23]

For every kickoff time of a week, takes the last board/site/index.html committed before it, rebuilds the window, TD and
best-combo slips from that page's own legs (games not yet started at that commit), and logs them stamped with the commit
time. So the record grades what the Parlays tab would have shown then, from boards that were live before each kickoff.
No Odds API credits: everything comes from the pages already saved.
"""
import os, sys, json, re, argparse, subprocess
import pandas as pd
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
from nflmodel import winrec as WR

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
ap = argparse.ArgumentParser(); ap.add_argument('--since', default='2026-11-23'); a = ap.parse_args()
git = lambda *x: subprocess.run(['git', *x], cwd=ROOT, check=True, capture_output=True, text=True).stdout
commits = [l.split(' ', 1) for l in git('log', '--format=%H %cI', f'--since={a.since}', '--', 'board/site/index.html').splitlines()]
commits = sorted((pd.Timestamp(t).tz_convert('UTC'), h) for h, t in commits)
pages = {}


def page(h):
    if h not in pages:
        m = re.search(r'id="td-data">(.*?)</script>', git('show', f'{h}:board/site/index.html'), re.S)
        pages[h] = json.loads(m.group(1)) if m else None
    return pages[h]


want = {}   # (season, week, kickoff) -> last commit before it
for t, h in commits:
    D = page(h)
    if not D or not D.get('legs') or not D.get('starts'): continue
    for g, ko in D['starts'].items():
        if not any(L['id'].startswith(f"g-{D['season']}_{D['week']:02d}_") and L['game'] == g for L in D['legs']): continue
        ko = pd.Timestamp(ko)
        if t < ko: want[(D['season'], D['week'], ko)] = (t, h)   # later commits replace earlier ones (commits are oldest first)
done = 0
for (season, week, ko), (t, h) in sorted(want.items()):
    D = page(h)
    stamp = t.strftime('%Y-%m-%dT%H%MZ')
    if os.path.exists(os.path.join(WR.LOG, f'{season}_wk{week:02d}_{stamp}.json')): continue
    # this week's games only: a page built Monday keeps last week's Monday night game until kickoff (nflmodel/carryover.py)
    wk = {L['game'] for L in D['legs'] if L['id'].startswith(f'g-{season}_{week:02d}_')}
    starts = {g: s for g, s in D['starts'].items() if g in wk}
    live = {g for g, s in starts.items() if pd.Timestamp(s) > t}
    legs = [L for L in D['legs'] if L['game'] in live and L.get('offers')]
    pos = {k: v.get('pos') for k, v in (D.get('logs') or {}).items()}
    try:
        modes = WR.build(legs, starts, pos)
    except Exception as e:
        print(f'week {week} {stamp}: skipped ({e})'); continue
    WR.log(season, week, stamp, modes, starts)
    done += 1
    print(f'week {week}, board {stamp} (before {ko:%a %H:%M}Z): ' + ', '.join(f"{k} {'/'.join(m['slips'])}" for k, m in modes.items()))
print(f'{done} logs written to {WR.LOG}')
