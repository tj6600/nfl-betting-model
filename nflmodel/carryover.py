"""Keep last week's not-yet-played games on the NFL board when the new week's board goes up (Thomas, 2026-11-23).

The Monday opener run builds next week's board on Monday afternoon, before Monday Night Football is played, so the
MNF game used to vanish from the site for its last few hours. scripts/td_board.py calls carry() after it has logged
the new week's picks: every game on the previous board (board/site/index.html) that hasn't kicked off and isn't on the
new week's board is copied over (its players, yards and alt-line rows, parlay legs, kickoff and game logs).

Carried legs keep their old week's identity so nothing grades them against the new week:
  id  = '<old id>~<old week>'   (old and new weeks share TD leg ids like 't-<player>'; the page needs them distinct)
  oid = '<old id>', wk = <old week>   (bank.py uses these to log and grade the leg as last week's bet)
grp and key get the same suffix so the builder never treats the two weeks' bets as one market.
They never enter the new week's logged picks or parlays (carry() runs after logging).
"""
import json, os, re
import pandas as pd

SITE = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'board', 'site')


def previous(path=None):
    path = path or os.path.join(SITE, 'index.html')
    if not os.path.exists(path): return None
    m = re.search(r'id="td-data">(.*?)</script>', open(path).read(), re.S)
    try: return json.loads(m.group(1)) if m else None
    except ValueError: return None


def carry(D, now, P=None):
    """Add P's (the previous board's) unplayed games from another week to D in place. Returns the games carried."""
    P = P if P is not None else previous()
    if not P: return []
    same = (P.get('season'), P.get('week')) == (D.get('season'), D.get('week'))
    old = {g for g in (P.get('carried') or {}).get('games', [])}   # games P itself kept from the week before
    if same and not old: return []
    now = pd.Timestamp(now)
    now = now.tz_localize('UTC') if now.tzinfo is None else now
    starts = D.setdefault('starts', {})
    keep = [g for g, t in (P.get('starts') or {}).items() if g not in starts and t and pd.Timestamp(t) > now and (not same or g in old)]
    if not keep: return []
    ks, wk = set(keep), int((P.get('carried') or {}).get('week') or P['week']) if same else int(P['week'])
    for g in keep: starts[g] = P['starts'][g]
    for k in ('players', 'yards', 'milestones'):
        D[k] = (D.get(k) or []) + [x for x in (P.get(k) or []) if x.get('game') in ks]
    sfx = f'~{wk}'
    for L in (P.get('legs') or []):
        if L.get('game') not in ks: continue
        if L.get('wk'): D.setdefault('legs', []).append(dict(L)); continue   # already carried once (a rebuild the same week)
        L = dict(L, oid=L['id'], wk=wk, id=L['id'] + sfx)
        for f in ('grp', 'key'):
            if L.get(f): L[f] = L[f] + sfx
        D.setdefault('legs', []).append(L)
    logs = D.setdefault('logs', {})
    for k, v in (P.get('logs') or {}).items(): logs.setdefault(k, v)
    if P.get('events'):   # Odds API event ids (live odds button)
        e = D.setdefault('events', {})
        for g in keep:
            if g in P['events']: e.setdefault(g, P['events'][g])
    if P.get('weather'):
        w = D.setdefault('weather', {})
        for g in keep:
            if g in P['weather']: w.setdefault(g, P['weather'][g])
    D['carried'] = dict(week=wk, games=keep)
    return keep
