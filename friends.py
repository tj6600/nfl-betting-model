"""Friends page (board/site/friends.html): Google sign-in, friend groups and the weekly group parlay (Thomas, 2026-11-18).

Each week every member of a group picks one leg from that week's NFL board; the legs together are the group's parlay,
and a leaderboard tracks whose legs hit. Sign-in, groups and picks live in Firebase (Auth + Firestore, set up by Thomas;
board/site/firebase-config.js holds the project's public web config, and firestore.rules is what keeps the data private).
Nothing here holds a secret.

This module does the parts that need no sign-in, from the built NFL page only (no Odds API key, no credits):
  * snapshot(): every leg on the week's board that hasn't kicked off is saved to odds_log/friends/<season>_wk<NN>.json,
    with its kickoff and how the page's Refresh button finds its result on ESPN. A leg stays in the file once seen, so a
    pick made Monday still counts if the leg leaves the board later.
  * grade(): final results from the free nflverse data (nflmodel.record.results, the Model record's grader).
  * build(): board/site/group/<season>_wk<NN>.json for the page (legs, kickoffs, results) and board/site/friends.html.
The page trusts only these files for kickoffs and results, so a pick saved after its leg kicked off is shown as late and
never counts, whatever a phone sends.

  python scripts/friends_board.py [--no-grade]
"""
import os, re, json, glob
import datetime as dt

ROOT = os.path.dirname(os.path.abspath(__file__))
SITE = os.path.join(ROOT, 'board', 'site')
LOG = os.path.join(ROOT, 'odds_log', 'friends')
OUT = os.path.join(SITE, 'group')
GRADE_AFTER_H = 4      # a leg is graded once its game kicked off this long ago (and nflverse has the final)
# Which days' games friends may pick, by week (Eastern kickoff day). Weeks not listed allow every game.
# Thomas, 2026-11-21: week 12 Sunday and Monday games only (no Thanksgiving Thursday or Black Friday).
PICK_DAYS = {'2026_wk12': {'Sun', 'Mon'}}
# Placeholder picks (Thomas, 2026-12-04): player props and alt lines are pulled on Saturday, so until then a friend can pick
# a player's alt rung or anytime TD that isn't on the board yet. It's saved with price 0 and shown as a placeholder, not
# a pulled leg. Its id is the board's own id (m-<pid>-<Kind>-<N>, t-<pid>), so once the real leg is pulled the pick shows
# its real price, and either way it's graded on the player's final stats like any other leg.
RUNGS = {'Rush': [10, 15, 20, 25, 30, 40, 50, 60, 70, 75, 80, 90, 100, 110, 120, 125, 130, 140, 150],
         'Rec': [10, 15, 20, 25, 30, 40, 50, 60, 70, 75, 80, 90, 100, 110, 120, 125, 130, 140, 150],
         'Recs': [2, 3, 4, 5, 6, 7, 8, 9, 10],
         'Pass': [150, 175, 200, 225, 250, 275, 300, 325, 350]}
PH_LO, PH_HI, PH_MAX = 0.08, 0.97, 8    # rungs offered: model chance in this range, at most PH_MAX per stat
PROJ_KIND = {'rush': 'Rush', 'rec': 'Rec', 'recs': 'Recs', 'pass': 'Pass'}


def pick_ok(key, kick):
    """May a leg kicking off at `kick` be picked in week `key` ('2026_wk12')?"""
    days = PICK_DAYS.get(key)
    if not days: return True
    from zoneinfo import ZoneInfo
    return _t(kick).astimezone(ZoneInfo('America/New_York')).strftime('%a') in days


def _now(): return dt.datetime.now(dt.timezone.utc)
def _t(s): return dt.datetime.fromisoformat(str(s).replace('Z', '+00:00'))


def _board():
    import bank
    return bank._data('index.html', 'td-data')


def _file(season, week): return os.path.join(LOG, f'{season}_wk{int(week):02d}.json')


def _load(f):
    return json.load(open(f)) if os.path.exists(f) else None


def _x(season, week, L):
    """[event, market, stat, side, line, player, [season, week, away, home]] as head.html's liveCheck reads it."""
    import calib as CAL
    from nflmodel import record as REC
    x = REC.grade_x(f'{season}_wk{int(week):02d}', L['id'], L['game'], L.get('gt') or L.get('label'))
    if x and x.get('m') == 'stat' and L.get('who'): x['nm'] = L['who']
    return CAL.compact_x(x) if x else None


def snapshot(D=None, now=None):
    """Add the board's not-yet-started legs to this week's file; returns the week's data."""
    D = D or _board()
    if not D or not D.get('legs'): return None
    now = now or _now()
    season, week = int(D['season']), int(D['week'])
    f = _file(season, week)
    W = _load(f) or dict(season=season, week=week, legs={})
    starts = D.get('starts') or {}
    added = 0
    for L in D['legs']:
        if L.get('wk'): continue   # a game kept from last week (nflmodel/carryover.py) isn't part of this week's group parlay
        price = (L.get('offers') or {}).get('DraftKings', L.get('price'))
        kick = starts.get(L.get('game'))
        if price is None or not kick or _t(kick) <= now: continue
        if not pick_ok(f'{season}_wk{week:02d}', kick): continue   # a day friends can't pick this week
        old = W['legs'].get(L['id'])
        if old:   # keep the leg; refresh its price and kickoff while it's still open
            old.update(price=int(price), kick=kick); continue
        x = _x(season, week, L)
        if not x: continue
        W['legs'][L['id']] = dict(kind=L['kind'], who=L.get('who'), label=L.get('label'), game=L['game'], team=L.get('team'),
                                  price=int(price), p=round(float(L.get('p') or 0), 4), kick=kick, x=x)
        added += 1
    ph = placeholders(D, W, now)
    W['updated'] = now.strftime('%Y-%m-%dT%H:%MZ')
    os.makedirs(LOG, exist_ok=True)
    json.dump(W, open(f, 'w'), separators=(',', ':'))
    print(f'Friends: {season} week {week}: {len(W["legs"])} legs ({added} new), {ph} placeholder players')
    return W


def placeholders(D, W, now):
    """Add or refresh W['ph'] {pid: {name, team, pos, game, kick, td, r: {Kind: [[N, p], ...]}}} from the board's
    projections (D.proj, D.ydist) and TD model (D.players), for games not kicked off. Rungs once offered are kept, so a
    pick on one is always graded; their chances are refreshed while the game is open."""
    from ladder_proj import _p_over
    season, week = int(D['season']), int(D['week'])
    key = f'{season}_wk{week:02d}'
    starts, dist = D.get('starts') or {}, D.get('ydist') or {}
    PH = W.setdefault('ph', {})
    seen = set()
    def entry(x):
        kick = starts.get(x.get('game'))
        if not kick or _t(kick) <= now or not pick_ok(key, kick): return None
        pid = x.get('pid') or x.get('id')
        e = PH.setdefault(pid, dict(name=x['name'], team=x.get('team'), pos=x.get('pos'), game=x['game'], kick=kick, td=None, r={}))
        e.update(kick=kick, pos=x.get('pos') or e.get('pos')); seen.add(pid)
        return e
    for x in D.get('proj') or []:
        K = PROJ_KIND.get(x.get('kind')); mu = float(x.get('projection') or 0)
        if not K or mu <= 0 or x['kind'] not in dist: continue
        e = entry(x)
        if e is None: continue
        ps = [(n, _p_over(dist[x['kind']], mu, n - 0.5)) for n in RUNGS[K]]
        ok = [(n, p) for n, p in ps if PH_LO <= p <= PH_HI]
        if len(ok) > PH_MAX:   # keep the rungs nearest a coin flip
            ok = sorted(sorted(ok, key=lambda t: abs(t[1] - 0.55))[:PH_MAX])
        want = {n for n, _ in ok} | {n for n, _ in e['r'].get(K, [])}
        if want: e['r'][K] = [[n, round(p, 3)] for n, p in ps if n in want]
    for x in D.get('players') or []:
        if x.get('model') is None: continue
        e = entry(x)
        if e is not None: e['td'] = round(float(x['model']) / 100, 3)
    for pid in [k for k, e in PH.items() if not e['r'] and e['td'] is None]: del PH[pid]
    return len(seen)


def ph_ids(e, pid):
    """Every leg id a placeholder player offers: {id: result key}."""
    out = {f'm-{pid}-{K}-{n}': f'{K}-{n}' for K, rs in e['r'].items() for n, _ in rs}
    if e.get('td') is not None: out[f't-{pid}'] = 'TD'
    return out


def grade(now=None):
    """Final results for every leg whose game should be over; a failed download just waits for the next run."""
    from nflmodel import record as REC
    now = now or _now()
    files = sorted(glob.glob(os.path.join(LOG, '*.json')))
    want, by = {}, {}
    for f in files:
        W = json.load(open(f)); by[f] = W
        late = lambda k: (now - _t(k)).total_seconds() > GRADE_AFTER_H * 3600
        ids = {i: L['game'] for i, L in W['legs'].items() if not L.get('r') and late(L['kick'])}
        for pid, e in (W.get('ph') or {}).items():
            if not e.get('res') and late(e['kick']): ids.update({i: e['game'] for i in ph_ids(e, pid)})
        if ids: want[(W['season'], W['week'])] = ids
    if not want: print('Friends: nothing to grade'); return 0
    try:
        res = REC.results(want)
    except Exception as e:
        print('Friends: grading skipped,', e); return 0
    n = 0
    for f, W in by.items():
        day = f'{W["season"]}_wk{W["week"]:02d}'
        hit = False
        for i, L in W['legs'].items():
            r = res.get((day, i))
            if r and not L.get('r'): L['r'] = r; n += 1; hit = True
        for pid, e in (W.get('ph') or {}).items():
            if e.get('res'): continue
            got = {k: res.get((day, i)) for i, k in ph_ids(e, pid).items()}
            if got and all(got.values()): e['res'] = got; n += len(got); hit = True
        if hit: json.dump(W, open(f, 'w'), separators=(',', ':'))
    print(f'Friends: graded {n} legs')
    return n


def build():
    """The page's week files plus friends.html."""
    os.makedirs(OUT, exist_ok=True)
    weeks = []
    for f in sorted(glob.glob(os.path.join(LOG, '*.json'))):
        W = json.load(open(f)); key = f'{W["season"]}_wk{W["week"]:02d}'
        W['legs'] = {i: L for i, L in W['legs'].items() if pick_ok(key, L['kick'])}
        ph = {pid: e for pid, e in (W.get('ph') or {}).items() if pick_ok(key, e['kick'])}
        weeks.append(dict(key=key, season=W['season'], week=W['week'], n=len(W['legs']),
                          first=min((L['kick'] for L in W['legs'].values()), default=None),
                          last=max((L['kick'] for L in W['legs'].values()), default=None)))
        days = sorted(PICK_DAYS.get(key, ()), key=['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].index)
        json.dump(dict(key=key, season=W['season'], week=W['week'], updated=W.get('updated'), legs=W['legs'], ph=ph, days=days),
                  open(os.path.join(OUT, key + '.json'), 'w'), separators=(',', ':'))
    D = _board() or {}
    cur = f'{int(D["season"])}_wk{int(D["week"]):02d}' if D.get('season') else (weeks[-1]['key'] if weeks else None)
    json.dump(dict(current=cur, weeks=weeks, built=_now().strftime('%Y-%m-%dT%H:%MZ')),
              open(os.path.join(OUT, 'index.json'), 'w'), separators=(',', ':'))
    page()
    print(f'Friends: {len(weeks)} week files, current {cur} -> board/site/friends.html')


def page():
    import bank
    B = os.path.join(ROOT, 'board')
    head = open(os.path.join(B, 'head.html')).read().replace('<title>Player Props Board</title>', '<title>Friends parlay</title>')
    html = ('<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n'
            '<meta name="robots" content="noindex, nofollow">\n' + bank.APP_HEAD + head + bank.SPORT_CSS
            + '\n<style>\n' + open(os.path.join(B, 'friends.css')).read() + '</style>\n</head>\n<body>\n'
            + bank.nav('friends') + open(os.path.join(B, 'friends_body.html')).read()
            + '<script src="firebase-config.js"></script>\n<script type="module">\n' + open(os.path.join(B, 'friends_app.js')).read()
            + '</script>\n</body>\n</html>\n')
    open(os.path.join(SITE, 'friends.html'), 'w').write(html)


def run(grade_it=True):
    snapshot()
    if grade_it: grade()
    build()


def safe_run(grade_it=False):
    """For the board scripts: a Friends failure never stops a board run."""
    try:
        run(grade_it)
    except Exception as e:
        import traceback; traceback.print_exc(); print('Friends skipped:', e)
