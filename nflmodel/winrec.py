"""The NFL Parlays tab's suggestions (Thomas, 2026-12-19): one slip per game window, a touchdown parlay for the week and the best
combo across windows. Built here once per board build, shown on the page as built (D['sug']), logged, and graded the way
they are placed: each window's slip from the last board saved before that window's first kickoff.

  windows: Thursday night, Friday, Saturday, Sunday early (before 3 PM ET), Sunday afternoon (3-7 PM), Sunday night (7 PM+),
           all of Sunday, Monday night. Slips of 2, 3 and 4 legs from the "Most likely to hit" pool (parlays.nfl_pools: 55%+,
           fairly priced, no flags, no main-line rushing Unders; 3+ legs lead with 70%+ alt lines), the same greedy builder
           and game-simulation links as the Parlay builder, up to 3 options per size that share no leg, player or game winner
           (Thomas 2026-12-20; one per size before), never filled with weaker legs.
  td:      anytime TDs only, whole week, likeliest first, one per game (2, 3, 4 legs), no flagged roles; option 2 = the next likeliest scorers.
  combo:   the likeliest single leg of each window (not "all of Sunday"); the mix of 2+ windows with the best chance that still
           pays even money or better (else the best expected return).
  td and combo are graded from the last board before the slip's first kickoff of the week's main slate (Sunday 1 PM), or before
  the slip's own first game when it has no Sunday game.

Logs: odds_log/parlays_win/<season>_wk<NN>_<stamp>.json = {'starts': {game: ISO kickoff}, 'modes': {key: {'slips': {n: [legs]}, 'sp': {n: p},
      'opts': {n: [[legs], ...]}, 'osp': {n: [p, ...]}}}} (opts from 2026-12-20; slips = option 1). Every option is graded.
Prices are Fanatics' (books.PRIMARY); a parlay wins at its legs' prices multiplied (books price same-game parlays their own way).
"""
import os, re, json, glob, math, itertools
import pandas as pd
import parlays as PZ
import books as BK

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
LOG = os.path.join(ROOT, 'odds_log', 'parlays_win')
ET = 'America/New_York'
SIZES = [2, 3, 4]
WINDOWS = [('thu', 'Thursday night'), ('fri', 'Friday'), ('sat', 'Saturday'), ('early', 'Sunday early'), ('late', 'Sunday afternoon'),
           ('snf', 'Sunday night'), ('sun', 'All of Sunday'), ('mnf', 'Monday night')]
EXTRA = [('combo', 'Best combo'), ('td', 'Touchdown parlay'), ('game', 'Game parlays')]
GAME_SIZES = [2, 3]   # one card per game (key 'gm:<game>'), parlays.game_slips; graded together as 'Game parlays'
NAME = dict(WINDOWS + EXTRA)


def _et(iso): return pd.Timestamp(iso).tz_convert(ET)


def in_window(k, iso):
    t = _et(iso); wd, h = t.day_name(), t.hour
    return {'thu': wd == 'Thursday', 'fri': wd == 'Friday', 'sat': wd == 'Saturday', 'early': wd == 'Sunday' and h < 15,
            'late': wd == 'Sunday' and 15 <= h < 19, 'snf': wd == 'Sunday' and h >= 19, 'sun': wd == 'Sunday', 'mnf': wd == 'Monday'}[k]


def _slip(s, sim):
    legs = [dict(id=L['id'], label=PZ._name(L), game=L['game'], price=int(L['price']), p=L['p']) for L in s]
    return legs, round(sim.p(s), 4) if sim else round(math.prod(L['p'] for L in s), 4)


# Window slips (Thomas, 2027-01-01): legs priced longer than -140 hit 46% where the board said 55% (87 slip legs, weeks 12-17,
# both halves); window slips without one went 22-13 (+15.5u), with one 13-50. Window slips and the combo now use only legs at
# -140 or shorter at the slip's book (alt lines fill in). The Touchdown parlay went 3-40 (3- and 4-leg 0-28): 2 legs only, each
# -140 or shorter. Same rules in board/app.js liveSug.
WIN_MAX_PRICE, TD_SIZES = -140, [2]
OPTS = 3   # options per window and size (Thomas 2026-12-20: 2-3 bets each, no leg shared between them)


def _m(): return {'slips': {}, 'sp': {}, 'opts': {}, 'osp': {}}


def _put(m, n, xs):
    """xs: [(legs, p), ...] best first. 'slips'/'sp' keep option 1 (older readers); 'opts'/'osp' hold every option."""
    if not xs: return
    n = str(n); m['slips'][n], m['sp'][n] = xs[0]
    m['opts'][n], m['osp'][n] = [x[0] for x in xs], [x[1] for x in xs]


def options(m, n):
    """[(slip, p), ...] for size n (str); logs from before 2026-12-20 have one option."""
    if 'opts' in m and n in m['opts']: return list(zip(m['opts'][n], m['osp'][n]))
    return [(m['slips'][n], m['sp'][n])]


def build(legs, starts, pos=None, book=None):
    """legs: the board's legs not yet started; starts: {game: ISO kickoff}. -> {key: {'slips': {n: [leg dicts]}, 'sp': {n: p}}}."""
    book = book or BK.PRIMARY
    pools = PZ.nfl_pools(legs, book)
    short = lambda L: L['price'] <= WIN_MAX_PRICE   # nfl_pools prices every leg at the book
    likely, alt_first = [L for L in pools['likely'] if short(L)], [L for L in pools['_alt_first'] if short(L)]
    sim = PZ.Sim('nfl', [dict(L, price=L['offers'].get(book, L['price'])) for L in legs], pos)
    metric = lambda L: L['p']
    out, tops = {}, []
    for k, _ in WINDOWS:
        gs = {g for g, t in starts.items() if t and in_window(k, t)}
        lk = [L for L in likely if L['game'] in gs]
        if not lk: continue
        af = [L for L in alt_first if L['game'] in gs]
        m = _m()
        for n in SIZES:
            pool = PZ._dedupe(af + lk) if n >= PZ.ALT_FIRST_SIZE else lk
            _put(m, n, [_slip(x, sim) for x in PZ.nfl_build(pool, n, OPTS, metric=metric, sim=sim)])
        if m['slips']: out[k] = m
        if k != 'sun':
            t = PZ.nfl_build(lk, 1, 1, metric=metric, sim=sim)
            if t: tops.append((k, PZ._at(t[0][0], book) if 'offers' in t[0][0] else t[0][0]))
    # best combo across windows
    best = None
    for r in range(2, len(tops) + 1):
        for c in itertools.combinations(tops, r):
            ls = [L for _, L in c]; d = math.prod(PZ.dec(L['price']) for L in ls); p = math.prod(L['p'] for L in ls)
            even = d >= 2; score = 10 + p if even else p * d
            if not best or score > best[0]: best = (score, ls, [k for k, _ in c])
    if best:
        legs_, p = _slip(best[1], None)
        out['combo'] = {'slips': {str(len(legs_)): legs_}, 'sp': {str(len(legs_)): p}, 'wins': best[2]}
    # game parlays (Thomas, 2027-01-02: "parlays for each day/game"): every game not started gets its own 2- and 3-leg slips
    gleg = [x for x in (PZ._at(L, book) for L in legs if book in L['offers'])
            if not x.get('flag') and not PZ.rush_under(x) and x['p'] >= PZ.GAME_P and -400 <= x['price'] <= WIN_MAX_PRICE]
    for g in sorted({L['game'] for L in gleg}, key=lambda g: starts.get(g) or ''):
        if not starts.get(g): continue
        m = _m()
        for n in GAME_SIZES:
            _put(m, n, [_slip(x, sim) for x in PZ.game_slips([L for L in gleg if L['game'] == g], n, OPTS, sim)])
        if m['slips']: out['gm:' + g] = m
    # touchdown parlay: likeliest anytime TDs, one per game
    td = sorted([x for x in (PZ._at(L, book) for L in legs if L['kind'] == 'TD' and not L.get('flag') and book in L['offers'])
                 if x['price'] <= WIN_MAX_PRICE], key=lambda L: -L['p'])
    one, seen = [], set()
    for L in td:
        if L['game'] in seen: continue
        seen.add(L['game']); one.append(L)
    m = _m()
    for n in TD_SIZES:   # option 1 = the n likeliest scorers, option 2 the next n, ... (no player or game shared inside a size)
        _put(m, n, [_slip(one[i * n:(i + 1) * n], None) for i in range(OPTS) if len(one) >= (i + 1) * n])
    if m['slips']: out['td'] = m
    return out


def log(season, week, stamp, modes, starts):
    os.makedirs(LOG, exist_ok=True)
    f = os.path.join(LOG, f'{season}_wk{week:02d}_{stamp}.json')
    if not os.path.exists(f): json.dump(dict(starts=starts, modes=modes), open(f, 'w'))
    return f


def _cut(k, slip, starts):
    """When this slip is placed: before its window's first kickoff (windows), else before Sunday's first game it has, or its own first game."""
    ks = [pd.Timestamp(starts[g]) for g in starts if starts[g] and in_window(k, starts[g])] if k in NAME and k not in ('td', 'combo') else []
    if ks: return min(ks)
    own = sorted(pd.Timestamp(starts[L['game']]) for L in slip if starts.get(L['game']))
    sun = [t for t in own if _et(t.isoformat()).day_name() == 'Sunday']
    return (sun or own or [None])[0]


def chosen():
    """{(day, key, n, option): (slip, p, stamp)}: for each week, window, size and option, the slip from the last log before that slip's placement time."""
    import livecache; livecache.sug_logs('nfl', LOG)   # slips re-picked on the page after a Refresh odds (Thomas, 2026-12-24)
    by = {}
    for f in sorted(glob.glob(os.path.join(LOG, '*.json'))):
        day, stamp = os.path.basename(f)[:-5].rsplit('_', 1)
        by.setdefault(day, []).append((pd.Timestamp(stamp.replace('Z', ''), tz='UTC'), f))
    out, cuts = {}, {}
    for day, fs in by.items():
        for t, f in fs:   # oldest first: the last log before a slip's placement time is what the page showed then
            X = json.load(open(f)); st = X['starts']; have = set()
            for k, m in X['modes'].items():
                for n in m['slips']:
                    for i, (s, p) in enumerate(options(m, n), 1):
                        key = (day, k, int(n), i); cut = _cut(k, s, st); have.add(key)
                        if cut is None or t < cut: out[key], cuts[key] = (s, p, t.isoformat()), cut
            # a later board (still before the placement time) that no longer offers that slip: nothing was shown, no bet
            for key in [x for x in out if x[0] == day and x not in have]:
                if cuts.get(key) is not None and t < cuts[key]: out.pop(key); cuts.pop(key)
    return out


def report(part=None):
    """For the Model record: each window / TD / combo at 2, 3 and 4 legs, graded at 1 unit, and every graded slip."""
    from nflmodel import record as REC
    import daywin as DW
    ch = {k: v for k, v in chosen().items() if DW.keep(v[2], part)}
    if not ch: return None
    want = {}
    for (day, k, n, i), (s, p, t) in ch.items():
        want.setdefault(REC._week(day), {}).update({L['id']: L['game'] for L in s})
    try: res = REC.results(want)
    except Exception as e: print('NFL window record: grading skipped,', e); res = {}
    starts = {}   # game -> kickoff, for each slip's game day (the record's day/week/month menus; Thomas, 2026-12-27)
    for f in glob.glob(os.path.join(LOG, '*.json')):
        try: starts.update({g: v for g, v in json.load(open(f)).get('starts', {}).items() if v})
        except Exception: pass
    def pkeys(day, s):
        ts = [_et(starts[L['game']]) for L in s if starts.get(L['game'])]
        g = max(ts).strftime('%Y-%m-%d') if ts else None   # a parlay counts on the day of its last game
        return (['d:' + g, 'm:' + g[:7]] if g else []) + ['w:' + day]
    rows, slips = [], []
    for (day, k, n, i), (s, p, t) in sorted(ch.items()):
        rr = [res.get((day, L['id'])) for L in s]
        if 'loss' in rr: out, u = 'lost', -1.0
        elif any(r is None for r in rr): out, u = 'open', 0.0
        else:
            live = [L for L, r in zip(s, rr) if r == 'win']
            out, u = ('push', 0.0) if not live else ('won', math.prod(PZ.dec(L['price']) for L in live) - 1)
        pay = math.prod(PZ.dec(L['price']) for L in s)
        slips.append(dict(week=int(day.split('_wk')[1]), key=k, n=n, opt=i, p=p, price=round(pay, 3), result=out, units=round(u, 3), at=t, k=pkeys(day, s),
                          legs=[dict(label=L['label'], game=L['game'], price=L['price'], p=L['p'], r=r or '', k='%d_wk%02d|%s' % (REC._week(day) + (L['id'],)))
                                for L, r in zip(s, rr)]))   # k: the leg's key in record.pending, for Refresh results
        if out in ('won', 'lost'): rows.append(dict(key='game' if k.startswith('gm:') else k, n=n, opt=i, won=out == 'won', p=p, units=u))
    groups = []
    for k in [w for w, _ in WINDOWS] + [e for e, _ in EXTRA]:
        for n in SIZES:
            x = [r for r in rows if r['key'] == k and r['n'] == n]
            if not x: continue
            w = sum(r['won'] for r in x); u = sum(r['units'] for r in x)
            groups.append(dict(key=k, name=NAME[k], n=n, bets=len(x), won=w, lost=len(x) - w, hit=w / len(x),
                               said=sum(r['p'] for r in x) / len(x), units=round(u, 2), roi=u / len(x)))
    tot = {}
    for n in SIZES + [0]:
        x = [r for r in rows if r['key'] not in ('sun',) and (n == 0 or r['n'] == n)]
        if x: tot[str(n)] = dict(bets=len(x), won=sum(r['won'] for r in x), units=round(sum(r['units'] for r in x), 2),
                                 said=sum(r['p'] for r in x) / len(x))
    byopt = {}   # option 1 vs 2 vs 3, all windows and sizes but "all of Sunday"
    for i in range(1, OPTS + 1):
        x = [r for r in rows if r['key'] != 'sun' and r['opt'] == i]
        if x: byopt[str(i)] = dict(bets=len(x), won=sum(r['won'] for r in x), units=round(sum(r['units'] for r in x), 2),
                                  said=sum(r['p'] for r in x) / len(x))
    names = dict(NAME, **{x['key']: x['key'][3:] for x in slips if x['key'].startswith('gm:')})
    return dict(groups=groups, slips=slips[::-1], total=tot, byopt=byopt, names=names)
