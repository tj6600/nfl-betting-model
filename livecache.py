"""Reuse a fresh "Refresh odds" pull in the scheduled runs (Thomas, 2026-12-01).

When someone taps Refresh odds (or Refresh all games) on the NFL or NHL board, the live-odds Worker (worker/odds-refresh.js)
keeps that game's odds. A scheduled pull that runs soon after asks the Worker for that saved copy (free: no Odds API
credits, the Worker reads its own storage) and, if it is less than REUSE_MINUTES old, uses it for that game instead of
pulling the game again. The board, the logged picks and the grading then all use the same prices the user saw.

The Worker's copy has Fanatics, DraftKings and FanDuel and every market the board uses for that sport. Anything that goes
wrong (Worker not reachable, not updated yet, copy too old, a market missing) means the game is pulled as before.
"""
import json, time, urllib.request

WORKER = 'https://gooner-odds.thomasjoyce6600.workers.dev'
ORIGIN = 'https://nfl-betting-model-u14v.onrender.com'   # the Worker only answers its own site (ALLOWED_ORIGINS)
REUSE_MINUTES = 60
_seen = {}


def saved(sport, event_id, markets, max_minutes=REUSE_MINUTES):
    """The Worker's saved odds for this game cut down to `markets` (comma list or iterable), or None.

    None when there's no copy, it is older than max_minutes, or one of these markets had no book in it."""
    want = set(markets.split(',') if isinstance(markets, str) else markets)
    k = (sport, event_id)
    if k not in _seen:
        try:
            req = urllib.request.Request(f'{WORKER}/saved/{sport}/{event_id}', headers={'Origin': ORIGIN, 'User-Agent': 'gooner-board'})
            with urllib.request.urlopen(req, timeout=10) as r:
                _seen[k] = json.loads(r.read())
        except Exception:
            _seen[k] = None
    s = _seen[k]
    if not s or not s.get('at') or not s.get('data'):
        return None
    age = (time.time() * 1000 - float(s['at'])) / 60000
    if age > max_minutes:
        return None
    d = dict(s['data'])
    books = []
    for bk in d.get('bookmakers', []):
        mk = [m for m in bk.get('markets', []) if m.get('key') in want]
        if mk:
            books.append({**bk, 'markets': mk})
    if not books or want - {m['key'] for bk in books for m in bk['markets']}:
        return None   # a market no book had then: pull the game fresh (it may be posted now)
    d['bookmakers'] = books
    d.pop('live', None)
    print(f"  reused the Refresh odds pull from {age:.0f} min ago for {d.get('away_team')} @ {d.get('home_team')} "
          f"({', '.join(sorted(want))}): 0 credits")
    return d
