"""NBA and NHL Parlays tab (Thomas, 2026-12-22: "replicate NFL tab for NBA and NHL"): the NFL Parlays tab's idea
(nflmodel/winrec.py) for a nightly slate. Built once per board build, shown on the page as built (D['sug']), logged and graded
the way they are placed.

  windows: Early games (tip before 7 PM ET), 7-9 PM games, Late games (9 PM or later), Whole slate. Slips of 2 and 3 legs
           (both boards cap suggestions at 3 legs) from the board's own "Most likely to hit" pool and greedy builder
           (parlays.build with the game simulation), up to 3 options per size that share no leg, player or game winner.
  combo:   the likeliest single leg of each window (not "whole slate"); the mix of 2+ windows with the best chance that still
           pays even money or better (else the best expected return).

Pools are the boards' own: NBA parlays.nba_likely() by chance; NHL parlays.likely() plus each game's winner pick, shaky Overs
swapped to the player's safer alt rung, no main-line shots/saves Overs, 3-leg slips lead with 70%+ alt rungs, saves never in a
same-game slip (as parlays.suggest(extra=True)).

Logs: <sport dir>/parlays_win/<day>_<stamp>.json = {'starts': {game: ISO tip}, 'modes': {key: {'slips': {n: legs}, 'sp': {n: p},
'opts': {n: [legs, ...]}, 'osp': {n: [p, ...]}}}}. Each window's slips are graded from the last log saved before the window's
first tip (combo: before its own first game); a later pre-tip log that no longer has the slip means nothing was shown, no bet.
Results come from the grading runs' leg_results.json ({day: {leg id: win|loss|push|void}}).
"""
import os, json, glob, math, itertools
import pandas as pd
import parlays as PZ

ET = 'America/New_York'
WINDOWS = [('early', 'Early games', 'Tip before 7 PM ET'), ('main', '7-9 PM games', 'Tip 7:00-8:59 PM ET'),
           ('late', 'Late games', 'Tip 9 PM ET or later'), ('all', 'Whole slate', 'Every game tonight')]
NAME = {k: n for k, n, _ in WINDOWS} | {'combo': 'Best combo', 'game': 'Game parlays'}
SIZES = [2, 3]
OPTS = 3
# NHL (Thomas, 2027-01-01): the 3-leg option 1 skips the 2-leg option 1's legs ('opt1'; True: every 3-leg option does, which
# replayed worse); SPREAD_COMBO: the best combo skips option 1's legs too (replayed worse, off)
SPREAD_3LEG, SPREAD_COMBO = 'opt1', False
# Game parlays (Thomas, 2027-01-02: "parlays for each day/game"): a card per game, parlays.game_slips (legs 60%+, -400 or longer,
# no flags, no main-line shots/saves Overs, no saves). Replay Dec 1-Jan 1 from boards in git: NHL 2-leg hit 55%/62% vs 47% said,
# +7.8u/+16.9u by half, 3-leg +12.8u/+1.6u. NBA: no version of it made money, so NBA keeps the windows only.
GAME_SPORTS = {'nhl'}
# the Parlays tabs went live (Thomas, 2026-12-22): slips from logs saved before this were rebuilt from the boards saved in git
# before each game (scripts/win_backfill.py, scripts/day_backfill.py, multi.tab_backfill) and are shown apart from live ones
GOLIVE = pd.Timestamp('2026-12-22T15:00:00Z')
DIRS = {'nba': os.path.join(os.path.dirname(os.path.abspath(__file__)), 'odds_log', 'nba'),
        'nhl': os.path.join(os.path.dirname(os.path.abspath(__file__)), 'odds_log', 'nhl')}


def in_window(k, iso):
    if k == 'all': return True
    h = pd.Timestamp(iso).tz_convert(ET).hour
    return h < 19 if k == 'early' else 19 <= h < 21 if k == 'main' else h >= 21


def pools(sport, legs):
    """(likely pool best first, alt-first list for 3+ legs, markets kept out of same-game slips)."""
    if sport == 'nba':
        return sorted([L for L in legs if PZ.nba_likely(L)], key=lambda L: (-L['p'], -L['edge'])), [], ()
    safer, first = PZ._alt_tools(legs)
    lk = lambda L: PZ.likely(L) or (L.get('pick') and L['p'] >= 0.55 and L['price'] >= PZ.MAX_JUICE and not L['flags'])
    pool = PZ._dedupe([safer(L) for L in sorted([L for L in legs if lk(L)], key=lambda L: (-L['p'], -L['edge']))])
    pool = [L for L in pool if L['price'] >= PZ.MAX_JUICE and not PZ.nhl_main_over(L)]
    return pool, [L for L in first if not PZ.nhl_main_over(L)], {'Saves', 'Alt saves'}


def _slip(s, sim):
    legs = [dict(id=L['id'], label=PZ._name(L), game=L['game'], price=int(L['price']), p=L['p']) for L in s]
    return legs, round(sim.p(s), 4) if sim else round(math.prod(L['p'] for L in s), 4)


def _m(): return {'slips': {}, 'sp': {}, 'opts': {}, 'osp': {}}


def _put(m, n, xs):
    if not xs: return
    n = str(n); m['slips'][n], m['sp'][n] = xs[0]
    m['opts'][n], m['osp'][n] = [x[0] for x in xs], [x[1] for x in xs]


def options(m, n):
    if 'opts' in m and n in m['opts']: return list(zip(m['opts'][n], m['osp'][n]))
    return [(m['slips'][n], m['sp'][n])]


def build(sport, legs, starts, pos=None):
    """legs: the board's legs of games not started; starts: {game: ISO tip}. -> {key: mode} as logged."""
    lk, first, no_sgp = pools(sport, legs)
    sim = PZ.Sim(sport, legs, pos or {})
    metric = lambda L: L['p']
    out, tops = {}, []
    for k, _, _ in WINDOWS:
        gs = {g for g, t in starts.items() if t and in_window(k, t)}
        pool = [L for L in lk if L['game'] in gs]
        if not pool: continue
        af = [L for L in first if L['game'] in gs]
        m = _m()
        # NHL (Thomas, 2027-01-01 "stop reusing legs"): option 1's 2-leg and 3-leg slips used to share the same top legs, so one
        # miss sank both. Now the 3-leg option 1 skips every leg, player, market and game winner of the 2-leg option 1; options
        # 2-3 only avoid the new option 1, as before. Replay Dec 1-Jan 1: -8.7u -> +2.3u, option 1 0-for nights 6 -> 3.
        s3, sc = sport == 'nhl' and SPREAD_3LEG, sport == 'nhl' and SPREAD_COMBO; used = set()
        for n in SIZES:
            p_ = PZ._dedupe(af + pool) if n >= PZ.ALT_FIRST_SIZE and af else pool
            if s3 and used and SPREAD_3LEG == 'opt1':   # only option 1 skips; options 2-3 then just avoid the new option 1
                xs = PZ.build(p_, n, 1, no_sgp=no_sgp, metric=metric, sim=sim, used=used)
                xs = (xs + PZ.build(p_, n, OPTS - 1, no_sgp=no_sgp, metric=metric, sim=sim, used={t for L in xs[0] for t in PZ.ties(L)}) if xs
                      else PZ.build(p_, n, OPTS, no_sgp=no_sgp, metric=metric, sim=sim))   # none without them: as before
            else: xs = PZ.build(p_, n, OPTS, no_sgp=no_sgp, metric=metric, sim=sim, used=used if s3 else None)
            _put(m, n, [_slip(x, sim) for x in xs])
            if xs: used |= {t for L in xs[0] for t in PZ.ties(L)}
        if m['slips']: out[k] = m
        if k != 'all':
            top = next((L for L in pool if not (sc and any(t in used for t in PZ.ties(L)))), None)
            if top: tops.append((k, top))
    if sport in GAME_SPORTS:   # game parlays (Thomas, 2027-01-02): each game's 2 and 3 legs with the best joint chance
        gl = [L for L in legs if L['p'] >= PZ.GAME_P and L['price'] >= -400 and not L['flags'] and not PZ.nhl_main_over(L)
              and L['kind'] not in no_sgp]
        for g in sorted({L['game'] for L in gl}, key=lambda g: starts.get(g) or ''):
            m = _m()
            for n in SIZES: _put(m, n, [_slip(x, sim) for x in PZ.game_slips([L for L in gl if L['game'] == g], n, OPTS, sim)])
            if m['slips']: out['gm:' + g] = m
    best = None
    for r in range(2, len(tops) + 1):
        for c in itertools.combinations(tops, r):
            ls = [L for _, L in c]
            if len({L.get('pid') or L['id'] for L in ls}) < len(ls): continue
            d = math.prod(PZ.dec(L['price']) for L in ls); p = math.prod(L['p'] for L in ls)
            score = 10 + p if d >= 2 else p * d
            if not best or score > best[0]: best = (score, ls, [k for k, _ in c])
    if best:
        legs_, p = _slip(best[1], None)
        out['combo'] = {'slips': {str(len(legs_)): legs_}, 'sp': {str(len(legs_)): p}, 'wins': best[2]}
    return out


def log(sport, day, stamp, modes, starts):
    d = os.path.join(DIRS[sport], 'parlays_win'); os.makedirs(d, exist_ok=True)
    f = os.path.join(d, f'{day}_{stamp}.json')
    if not os.path.exists(f): json.dump(dict(starts=starts, modes=modes), open(f, 'w'))
    return f


def _cut(k, slip, starts):
    if k in NAME and k != 'combo':
        ks = [pd.Timestamp(t) for t in starts.values() if t and in_window(k, t)]
        if ks: return min(ks)
    own = sorted(pd.Timestamp(starts[L['game']]) for L in slip if starts.get(L['game']))
    return own[0] if own else None


def chosen(sport):
    """{(day, key, n, option): (slip, p, stamp)} from the last log before each slip's placement time."""
    if sport == 'nhl':   # slips re-picked on the page after a Refresh odds (Thomas, 2026-12-24); NBA has no Refresh odds
        import livecache; livecache.sug_logs(sport, os.path.join(DIRS[sport], 'parlays_win'))
    by = {}
    for f in sorted(glob.glob(os.path.join(DIRS[sport], 'parlays_win', '*.json'))):
        day, stamp = os.path.basename(f)[:-5].split('_', 1)
        by.setdefault(day, []).append((pd.Timestamp(stamp.replace('Z', ''), tz='UTC'), f))
    out, cuts = {}, {}
    for day, fs in by.items():
        for t, f in sorted(fs):
            X = json.load(open(f)); st = X['starts']; have = set()
            for k, m in X['modes'].items():
                for n in m['slips']:
                    for i, (s, p) in enumerate(options(m, n), 1):
                        key = (day, k, int(n), i); cut = _cut(k, s, st); have.add(key)
                        if cut is None or t < cut: out[key], cuts[key] = (s, p, t.isoformat()), cut
            for key in [x for x in out if x[0] == day and x not in have]:
                if cuts.get(key) is not None and t < cuts[key]: out.pop(key); cuts.pop(key)
    return out


def keep(stamp, part):
    """part 'live': logged after the tab went live; 'rebuilt': rebuilt before it; None: both."""
    if part is None: return True
    return (pd.Timestamp(stamp) >= GOLIVE) == (part == 'live')


EMPTY = lambda: dict(groups=[], slips=[], total={}, byopt={}, names=NAME)


def split(fn):
    """The record's Parlays tab section: slips logged since go-live, with the rebuilt history apart (W.rebuilt)."""
    live = fn('live'); reb = fn('rebuilt')
    if not live and not reb: return None
    out = live or dict(EMPTY(), names=(reb or {}).get('names', NAME))
    out['rebuilt'] = reb; out['golive'] = GOLIVE.isoformat()
    return out


def report(sport, part=None):
    """For the Model record's "Parlays tab" section (same shape as the NFL one, by day instead of week)."""
    ch = {k: v for k, v in chosen(sport).items() if keep(v[2], part)}
    if not ch: return None
    f = os.path.join(DIRS[sport], 'leg_results.json')
    res = json.load(open(f)) if os.path.exists(f) else {}
    rows, slips = [], []
    for (day, k, n, i), (s, p, t) in sorted(ch.items()):
        rr = [(res.get(day) or {}).get(L['id']) for L in s]
        if 'loss' in rr: out, u = 'lost', -1.0
        elif any(r is None for r in rr): out, u = 'open', 0.0
        else:
            live = [L for L, r in zip(s, rr) if r == 'win']
            out, u = ('push', 0.0) if not live else ('won', math.prod(PZ.dec(L['price']) for L in live) - 1)
        slips.append(dict(day=day, key=k, n=n, opt=i, p=p, price=round(math.prod(PZ.dec(L['price']) for L in s), 3), result=out,
                          units=round(u, 3), at=t, legs=[dict(label=L['label'], game=L['game'], price=L['price'], p=L['p'], r=r or '', k=f"{day}|{L['id']}")
                                for L, r in zip(s, rr)]))   # k: the leg's key in the record's pending list, for Refresh results
        if out in ('won', 'lost'): rows.append(dict(key='game' if k.startswith('gm:') else k, n=n, opt=i, won=out == 'won', p=p, units=u))
    groups = []
    for k in [w for w, _, _ in WINDOWS] + ['combo', 'game']:
        for n in sorted({r['n'] for r in rows}):
            x = [r for r in rows if r['key'] == k and r['n'] == n]
            if not x: continue
            w = sum(r['won'] for r in x); u = sum(r['units'] for r in x)
            groups.append(dict(key=k, name=NAME[k], n=n, bets=len(x), won=w, lost=len(x) - w, hit=w / len(x),
                               said=sum(r['p'] for r in x) / len(x), units=round(u, 2), roi=u / len(x)))
    agg = lambda x: dict(bets=len(x), won=sum(r['won'] for r in x), units=round(sum(r['units'] for r in x), 2), said=sum(r['p'] for r in x) / len(x))
    tot = {str(n): agg(x) for n in SIZES + [0] if (x := [r for r in rows if r['key'] != 'all' and (n == 0 or r['n'] == n)])}
    byopt = {str(i): agg(x) for i in range(1, OPTS + 1) if (x := [r for r in rows if r['key'] != 'all' and r['opt'] == i])}
    names = dict(NAME, **{x['key']: x['key'][3:] for x in slips if x['key'].startswith('gm:')})
    return dict(groups=groups, slips=slips[::-1], total=tot, byopt=byopt, names=names)


def page_data(sport, legs, games, players, day, log_it=True):
    """For a board build: D['sug'] (+ the log) from legs of games not started. Never raises."""
    try:
        now = pd.Timestamp.now(tz='UTC')
        starts = {g['game']: g.get('start') for g in games}
        live = {g for g, t in starts.items() if t and pd.Timestamp(t) > now}
        sug = build(sport, [L for L in legs if L['game'] in live], {g: t for g, t in starts.items() if g in live},
                    {x['id']: x.get('pos') for x in players})
        if log_it and sug: log(sport, day, now.strftime('%Y-%m-%dT%H%MZ'), sug, starts)
        return sug
    except Exception as e:
        print(f'{sport.upper()} Parlays tab suggestions skipped:', e); return None


def safe_report(sport):
    try: return split(lambda part: report(sport, part))
    except Exception as e: print(f'{sport.upper()} Parlays tab record skipped:', e); return None
