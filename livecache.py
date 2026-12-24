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


_synced = set()


def sug_logs(sport, log_dir):
    """Save the Parlays tab slips that a board re-picked in the browser right after a Refresh odds (Thomas, 2026-12-24) as
    Parlays tab logs, so the record grades what the page showed after the refresh. The Worker keeps them 14 days
    (POST /sug/<sport>, only with a fresh pull of the refreshed games); each becomes <log_dir>/<day>_<stamp>.json stamped
    with the Worker's own time of saving, like a board run's log. Once per process; never raises. -> files written."""
    if sport in _synced:
        return 0
    _synced.add(sport)
    import os, re, datetime
    try:
        req = urllib.request.Request(f'{WORKER}/sug/{sport}/list', headers={'Origin': ORIGIN, 'User-Agent': 'gooner-board'})
        with urllib.request.urlopen(req, timeout=15) as r:
            logs = json.loads(r.read()).get('logs') or []
    except Exception as e:
        print(f'  {sport.upper()} re-picked Parlays tab slips: none from the Worker ({e})')
        return 0
    day_ok = re.compile(r'^\d{4}_wk\d{2}$' if sport == 'nfl' else r'^\d{4}-\d{2}-\d{2}$')
    leg_ok = lambda L: isinstance(L, dict) and all(k in L for k in ('id', 'label', 'game', 'price', 'p'))
    n = 0
    for x in logs:
        try:
            day, modes, starts = str(x['day']), x['modes'], x['starts']
            if not day_ok.match(day) or not isinstance(modes, dict) or not isinstance(starts, dict):
                continue
            ok = all(isinstance(m, dict) and all(leg_ok(L) for s in (m.get('slips') or {}).values() for L in s)
                     and all(leg_ok(L) for xs in (m.get('opts') or {}).values() for s in xs for L in s) for m in modes.values())
            if not ok:
                continue
            t = datetime.datetime.fromtimestamp(float(x['at']) / 1000, tz=datetime.timezone.utc)
            # a board run's log of the same minute keeps its name: this one goes a minute or two later
            fs = [os.path.join(log_dir, f'{day}_{(t + datetime.timedelta(minutes=k)).strftime("%Y-%m-%dT%H%MZ")}.json') for k in range(3)]
            if any(os.path.exists(f) and json.load(open(f)).get('refresh_at') == x['at'] for f in fs):
                continue   # saved by an earlier run
            os.makedirs(log_dir, exist_ok=True)
            f = next((f for f in fs if not os.path.exists(f)), None)
            if f:
                json.dump(dict(starts=starts, modes=modes, refresh_at=x['at']), open(f, 'w')); n += 1
        except Exception as e:
            print(f'  {sport.upper()} re-picked Parlays tab slips: one skipped ({e})')
    if n:
        print(f'  saved {n} Parlays tab log{"s" if n != 1 else ""} re-picked after a Refresh odds ({sport.upper()})')
    return n
