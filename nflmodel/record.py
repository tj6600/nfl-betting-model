"""NFL model record: grade the board's logged picks and suggested parlays at their book's prices (Fanatics first, else
DraftKings, from 2026-11-23; DraftKings before).

Free data only: final scores from the nflverse games file (nflmodel.model.G), rushing/receiving/TD stats from the
play-by-play (touchdowns._player_games), passing yards from nflverse weekly stats (passing.load).
  * picks: odds_log/nfl_legs/<season>_wk<NN>.json, the board's categorized legs, saved the first time a week's board builds.
  * parlays: odds_log/parlays/<season>_wk<NN>_<stamp>.json (parlays.log(..., nfl=True)), graded by parlays.grade.
A leg is graded only once its game is final. A player who didn't play voids his yards/receptions bet, as books do;
an anytime TD for a player with no touches counts as a loss, as in scripts/td_grade.py.
"""
import os, re, glob, json
import pandas as pd
import parlays as PZ
import books as BK

ROOT = os.path.join(os.path.dirname(__file__), '..')
LOG = os.path.join(ROOT, 'odds_log')
RX_G = re.compile(r'^g-(\d{4}_\d{2}_[A-Z]+_[A-Z]+)-(ml|sp|tot)-([A-Za-z]+)(?:-(-?[\d.]+))?$')
RX_Y = re.compile(r'^y-(.+)-(Rush|Rec|Recs|Pass)-(Over|Under)-(-?[\d.]+)$')
RX_M = re.compile(r'^m-(.+)-(Rush|Rec|Recs|Pass)-(\d+)$')
STAT = {'Rush': 'rush_yds', 'Rec': 'rec_yds', 'Recs': 'receptions', 'Pass': 'passing_yards'}


def started(season, week, now=None):
    """'AWAY @ HOME' for this week's games that have kicked off (nflverse gameday + gametime are US Eastern).
    A board built after kickoff knows how the game went (snaps, injuries), so those legs are never logged as picks."""
    from nflmodel.model import G
    now = pd.Timestamp.now(tz='UTC') if now is None else pd.Timestamp(now)
    g = G[(G.season == season) & (G.week == week)]
    ko = pd.to_datetime(g.gameday.astype(str) + ' ' + g.gametime.fillna('00:00')).dt.tz_localize('America/New_York')
    return set((g.away_team + ' @ ' + g.home_team)[ko.dt.tz_convert('UTC') <= now])


# games before Sunday get their own slate (Tuesday/Wednesday added 2026-11-26: week 12's Wednesday GB @ LA had no parlays of its
# own, and counting it in the Sunday slate made that slate grade Wednesday's board instead of the last one before Sunday)
EARLY = {1: 'tue', 2: 'wed', 3: 'thu', 4: 'fri', 5: 'sat'}
EARLY_DAY = {v: k for k, v in EARLY.items()}


def early_slates(season, week):
    """{'wed': ..., 'thu': {'AWAY @ HOME', ...}, 'fri': ..., 'sat': ...} for this week's games played Tuesday to Saturday. Each slate gets
    its own parlay log (<season>_wk<NN>thu_*.json) built from those games alone, so a Thursday game's parlays count on
    Thursday in the Model record, the way the Parlay builder offers them that day (the week's log mixes it into
    Sunday slips). Week 10's Thursday log was added by hand; Thomas noticed week 11's was missing (2026-11-20)."""
    from nflmodel.model import G
    g = G[(G.season == season) & (G.week == week)]
    out = {}
    for x in g.itertuples():
        tag = EARLY.get(pd.Timestamp(x.gameday).weekday())
        if tag: out.setdefault(tag, set()).add(f'{x.away_team} @ {x.home_team}')
    return out


def log_legs(season, week, legs):
    """Save this week's categorized legs once (the earliest board of the week is the record)."""
    d = os.path.join(LOG, 'nfl_legs'); os.makedirs(d, exist_ok=True)
    f = os.path.join(d, f'{season}_wk{week:02d}.json')
    if not os.path.exists(f):
        # priced at Fanatics when it offers the bet, else DraftKings (books.py; DraftKings only before 2026-11-23)
        keep = [dict(id=l['id'], kind=l['kind'], label=PZ._name(l), game=l['game'], cat=l['cat'], p=l['p'], book=BK.pick(l['offers']),
                     price=int(l['offers'][BK.pick(l['offers'])])) for l in legs if l.get('cat') and BK.pick(l['offers'])]
        json.dump(keep, open(f, 'w'))
    return f


def log_offm(season, week, legs):
    """Off-market legs (scripts/td_board.py offm_tag): each one's first price seen before kickoff, at the soft book Thomas
    would use (Fanatics first). Kept across runs, so a leg stays in the record once it was off-market (no hindsight)."""
    d = os.path.join(LOG, 'nfl_offm'); os.makedirs(d, exist_ok=True)
    f = os.path.join(d, f'{season}_wk{week:02d}.json')
    have = json.load(open(f)) if os.path.exists(f) else {}
    n0 = len(have)
    for l in legs:
        t = l.get('offm')
        if not t or l['id'] in have: continue
        b = next((x for x in BK.ORDER + ['FanDuel'] if x in t['books'] and x in l['offers']), None)
        if not b: continue
        have[l['id']] = dict(id=l['id'], kind=l['kind'], label=PZ._name(l), game=l['game'], p=l['p'], book=b, price=int(l['offers'][b]),
                             mid=t['mid'], by=t['by'])
    if len(have) != n0 or not os.path.exists(f): json.dump(have, open(f, 'w'))
    return f


def graded_logs():
    """{day: parlay log} the Model record grades: for each slate ('2026_wk11', or '2026_wk11thu' for that week's Thursday
    game alone), the LAST log saved before the slate's first kickoff, i.e. the board someone betting that day saw.
    It used to be the earliest log, but the Monday opener often has no player props or injury news yet: week 11's
    Monday "most likely" 3-leg suggestions were all spreads and totals at ~56-58% a leg (~19% a slip), while
    Saturday's board offered ~50% slips (Thomas, 2026-11-23). Every log holds only games not yet kicked off
    (td_board.py, started()), so no log knows a result. Falls back to the earliest log when none beats kickoff."""
    from nflmodel.model import G
    by = {}
    for f in sorted(glob.glob(os.path.join(LOG, 'parlays', '*.json'))):
        day, stamp = os.path.basename(f)[:-5].rsplit('_', 1)
        by.setdefault(day, []).append((pd.Timestamp(stamp.replace('Z', ''), tz='UTC'), f))
    out = {}
    for day, fs in by.items():
        s, w = _week(day); tag = day.split('_wk')[1][2:]
        g = G[(G.season == s) & (G.week == w)]
        wd = pd.to_datetime(g.gameday).dt.weekday
        g = g[wd == EARLY_DAY[tag]] if tag else g[~wd.isin(list(EARLY))]
        ko = pd.to_datetime(g.gameday.astype(str) + ' ' + g.gametime.fillna('00:00')).dt.tz_localize('America/New_York')
        first = ko.min().tz_convert('UTC') if len(ko) else None
        before = [f for t, f in fs if first is not None and t < first]
        out[day] = before[-1] if before else fs[0][1]
    return out


def _week(day):   # '2026_wk10', or '2026_wk10thu' (also tue/wed/fri/sat) for a log of one week's Thursday game alone
    s, w = day.split('_wk'); return int(s), int(w[:2])


def results(want):
    """want: {(season, week): {leg_id: 'AWAY @ HOME'}} -> {(day, leg_id): 'win'|'loss'|'push'|'void'} for final games."""
    if not want: return {}
    from nflmodel.model import G
    from nflmodel import touchdowns as T
    seasons = sorted({s for s, _ in want})
    pg = T._player_games(seasons)
    pbp_games = set(pg.game_id)
    st = pg.groupby(['season', 'week', 'pid'])[['tds', 'rush_yds', 'rec_yds', 'receptions']].sum()
    qb, qweeks = None, set()
    if any('-Pass-' in i for ids in want.values() for i in ids):
        from nflmodel import passing as PY
        q = PY.load(seasons); qweeks = set(zip(q.season, q.week))
        qb = q.groupby(['season', 'week', 'pid']).passing_yards.sum()
    g = G.set_index('game_id')
    out = {}
    for (s, w), ids in want.items():
        day = f'{s}_wk{w:02d}'
        for i, game in ids.items():
            r = None
            m = RX_G.match(i)
            if m:
                gid, mk, side, pt = m.groups()
                if gid not in g.index or g.loc[gid, 'result'] != g.loc[gid, 'result']: continue
                res, tot, home = float(g.loc[gid, 'result']), float(g.loc[gid, 'total']), g.loc[gid, 'home_team']
                if mk == 'tot': x = (tot - float(pt)) * (1 if side == 'Over' else -1)
                else: x = (res if side == home else -res) + (float(pt) if mk == 'sp' else 0)
                r = 'win' if x > 0 else 'push' if x == 0 else 'loss'
            else:
                away, home = game.split(' @ '); gid = f'{s}_{w:02d}_{away}_{home}'
                if gid not in pbp_games: continue
                if i.startswith('t-'):
                    k = (s, w, i[2:]); r = 'win' if k in st.index and st.loc[k, 'tds'] > 0 else 'loss'
                else:
                    m = RX_Y.match(i) or RX_M.match(i)
                    if not m: continue
                    pid, kind = m.group(1), m.group(2); k = (s, w, pid)
                    if kind == 'Pass':
                        if (s, w) not in qweeks: continue          # weekly stats not posted yet
                        a = qb.loc[k] if k in qb.index else None
                    else:
                        a = st.loc[k, STAT[kind]] if k in st.index else None
                    if a is None or a != a: r = 'void'
                    elif RX_M.match(i): r = 'win' if a >= int(m.group(3)) else 'loss'
                    else:
                        line = float(m.group(4)); x = (a - line) * (1 if m.group(3) == 'Over' else -1)
                        r = 'win' if x > 0 else 'push' if x == 0 else 'loss'
            out[(day, i)] = r
    return out


ESPN_ST = {'Rush': 'rush', 'Rec': 'rec', 'Recs': 'recs', 'Pass': 'pass'}


def grade_x(day, i, game, label):
    """How the page's Refresh results button finds a leg's result on ESPN (calib.Pending): None if it can't."""
    import calib as CAL
    s_, w_ = _week(day); away, home = game.split(' @ ')
    x = dict(wk=[s_, w_, away, home])
    m = RX_G.match(i)
    if m:
        _, mk, side, pt = m.groups()
        x.update(m=mk, sd=side if mk == 'tot' else ('home' if side == home else 'away'), ln=float(pt) if pt and mk != 'ml' else None)
        return x
    x['nm'] = CAL.player_name(label)
    if i.startswith('t-'): x.update(m='stat', st='td', sd='Over', ln=0.5)
    elif RX_Y.match(i): y = RX_Y.match(i); x.update(m='stat', st=ESPN_ST[y.group(2)], sd=y.group(3), ln=float(y.group(4)))
    elif RX_M.match(i): y = RX_M.match(i); x.update(m='stat', st=ESPN_ST[y.group(2)], sd='Over', ln=int(y.group(3)) - 0.5)
    else: return None
    return x


MKT = {'Game': 'Game lines', 'TD': 'Anytime TDs', 'Rush': 'Yards and receptions', 'Rec': 'Yards and receptions',
       'Recs': 'Yards and receptions', 'Pass': 'Yards and receptions'}


def moneylines():
    """Every game's moneyline pick, rebuilt from logged data only (no hindsight, no odds credits):
    the model's win chance from the week's picks file (odds_log/picks/<season>_wk<NN>.csv) blended 50/50 with the
    DraftKings/FanDuel no-vig chance as the board does, at the first saved odds snapshot taken after the picks were
    logged and before kickoff. The pick is the side given 50%+, graded at that snapshot's Fanatics price (DraftKings when
    Fanatics has none, and for week 11 and earlier, as they were picked then)."""
    import calib as CAL
    from nflmodel.model import G
    snaps = sorted(glob.glob(os.path.join(LOG, 'snapshots', '*.csv')))
    if not snaps: return []
    SN = pd.concat([pd.read_csv(f) for f in snaps], ignore_index=True)
    SN = SN[(SN.market == 'moneyline') & SN.book.isin(['draftkings', 'fanduel', 'fanatics'])]
    SN = SN[pd.to_datetime(SN.taken_at, format='%Y-%m-%dT%H%MZ', utc=True) < pd.to_datetime(SN.kickoff, utc=True)]
    g = G.set_index('game_id'); rows = []
    for f in sorted(glob.glob(os.path.join(LOG, 'picks', '*_wk[0-9][0-9].csv'))):
        P = pd.read_csv(f); P = P[P.market == 'moneyline']
        for gid, pg in P.groupby('game_id'):
            if gid not in g.index or g.loc[gid, 'result'] != g.loc[gid, 'result']: continue
            home, away = g.loc[gid, 'home_team'], g.loc[gid, 'away_team']
            q = SN[(SN.home_team == home) & (SN.away_team == away) & (SN.taken_at >= pg.logged_at.iloc[0])]
            hb = 'fanatics' if str(g.loc[gid, 'gameday'])[:10] >= BK.SINCE and (q.book == 'fanatics').any() else 'draftkings'
            dk = q[q.book == hb]
            if dk.empty: continue
            first = dk.taken_at.min(); q = q[q.taken_at == q[q.taken_at >= first].groupby('book').taken_at.transform('min')]
            best = None
            for x in pg.itertuples():
                nv = []
                for b, bq in q.groupby('book'):
                    a, o = bq[bq.side == x.side], bq[bq.side != x.side]
                    if len(a) and len(o): ia, io = 1 / PZ.dec(a.price.iloc[0]), 1 / PZ.dec(o.price.iloc[0]); nv.append(ia / (ia + io))
                pr = dk[(dk.taken_at == first) & (dk.side == x.side)]
                if not nv or pr.empty: continue
                bk = min(0.99, max(0.005, sum(nv) / len(nv))); w = 0.5 * min(1.0, max(0.4, (bk - 0.03) / 0.22))
                pp = w * float(x.model_prob) + (1 - w) * bk
                if best is None or pp > best['p']: best = dict(p=pp, side=x.side, price=int(pr.price.iloc[0]))
            if best is None: continue
            res = float(g.loc[gid, 'result']); m = res if best['side'] == home else -res
            if m == 0: continue   # a tie pushes
            rows.append(dict(p=best['p'], won=m > 0, units=PZ.dec(best['price']) - 1 if m > 0 else -1.0, date=str(g.loc[gid, 'gameday'])[:10]))
    return rows


def record():
    """Report for the NFL Model record tab: graded picks by category and market, plus suggested parlays."""
    want, picks = {}, {}
    for f in sorted(glob.glob(os.path.join(LOG, 'nfl_legs', '*.json'))):
        day = os.path.basename(f)[:-5]; picks[day] = json.load(open(f))
        want.setdefault(_week(day), {}).update({l['id']: l['game'] for l in picks[day]})
    plogs = graded_logs()
    for day, f in plogs.items():
        for m in json.load(open(f)).values():
            for slips in m['slips'].values():
                for s in slips: want.setdefault(_week(day), {}).update({L['id']: L['game'] for L in s})
    offm = {}
    for f in sorted(glob.glob(os.path.join(LOG, 'nfl_offm', '*.json'))):
        day = os.path.basename(f)[:-5]; offm[day] = list(json.load(open(f)).values())
        want.setdefault(_week(day), {}).update({l['id']: l['game'] for l in offm[day]})
    import bank as BANK   # Bank Builder slips' NFL legs (bank.py) are graded here too
    bw = BANK.nfl_wanted()
    for k, ids in bw.items(): want.setdefault(k, {}).update(ids)
    try:
        res = results(want)
    except Exception as e:   # data download failed: show what's logged, grade next run
        print('NFL record: grading skipped,', e); res = {}
    bf = os.path.join(BANK.LOG, 'nfl_results.json')   # kept across runs, so a failed download loses nothing
    bres = json.load(open(bf)) if os.path.exists(bf) else {}
    for (se, wk), ids in bw.items():
        for i in ids:
            v = res.get(('%d_wk%02d' % (se, wk), i))
            if v: bres.setdefault('%d_wk%02d' % (se, wk), {})[i] = v
    if bw: os.makedirs(BANK.LOG, exist_ok=True); json.dump(bres, open(bf, 'w'))
    # a parlay log like 2026_wk10thu_* grades with its week's results
    res.update({(d, i): v for d in plogs if d not in picks for (d0, i), v in list(res.items()) if d0 == '%d_wk%02d' % _week(d)})
    from nflmodel.model import G as _G
    gday = {(int(x.season), int(x.week), f'{x.away_team} @ {x.home_team}'): str(x.gameday)[:10] for x in _G.itertuples()}
    day_of = lambda day, game: gday.get(_week(day) + (game,))
    rows = []
    for day, ls in picks.items():
        for l in ls:
            r = res.get((day, l['id']))
            if l['cat'] == 'Check role': continue   # a warning, not a pick
            if l['kind'] == 'Milestone': continue   # alt lines aren't counted; the main over/under covers the player (Thomas, 2026-11-14)
            if r in ('win', 'loss'):
                rows.append(dict(cat=l['cat'], mkt=MKT.get(l['kind'], l['kind']), won=r == 'win', p=l['p'],
                                 units=PZ.dec(l['price']) - 1 if r == 'win' else -1.0, date=day_of(day, l['game'])))
    # off-market legs (Thomas, 2026-12-09): the soft side of a number that was off the other books' middle number
    orows = []
    for day, ls in offm.items():
        for l in ls:
            r = res.get((day, l['id']))
            if r in ('win', 'loss'):
                orows.append(dict(won=r == 'win', p=l['p'], book=l['book'], units=PZ.dec(l['price']) - 1 if r == 'win' else -1.0,
                                  be=1 / PZ.dec(l['price']), date=day_of(day, l['game'])))
    # the legs the parlay suggestions chose, each as a 1-unit straight bet at its DK price (alt lines included)
    plegs = {}
    for mode in PZ.MODE_NAME:
        star, every = {}, {}
        for day, f in plogs.items():
            m = json.load(open(f)).get(mode)
            if not m: continue
            for k, slips in m['slips'].items():
                for i, sl in enumerate(slips):
                    for L in sl:
                        r = res.get((day, L['id']))
                        if r not in ('win', 'loss'): continue
                        row = dict(won=r == 'win', p=L['p'], alt=L['id'].startswith('m-'),
                                   units=PZ.dec(L['price']) - 1 if r == 'win' else -1.0, date=day_of(day, L['game']))
                        every[(day, L['id'])] = row
                        if str(m['best']) == k and i == 0: star[(day, L['id'])] = row
        plegs[mode] = (star, every)
    # calibration by leg type (calib.py): the moneyline pick in every game, then the board's logged picks by market
    import calib as CAL
    try: ml = moneylines()
    except Exception as e: print('NFL record: moneylines skipped,', e); ml = []
    cr = []
    for day, ls in picks.items():
        for l in ls:
            r = res.get((day, l['id']))
            if l['cat'] == 'Check role' or r not in ('win', 'loss'): continue
            cr.append(dict(kind=l['kind'], id=l['id'], p=l['p'], won=r == 'win', units=PZ.dec(l['price']) - 1 if r == 'win' else -1.0,
                           date=day_of(day, l['game'])))
    lg = {}
    for day, f in plogs.items():
        for m in json.load(open(f)).values():
            for slips in m['slips'].values():
                for sl in slips:
                    for L in sl:
                        r = res.get((day, L['id']))
                        if r in ('win', 'loss'): lg[(day, L['id'])] = dict(p=L['p'], won=r == 'win', units=PZ.dec(L['price']) - 1 if r == 'win' else -1.0,
                                                                           date=day_of(day, L['game']))
    graded = {k: v for k, v in res.items() if v}
    slip_day = lambda day, sl: max((day_of(day, L['game']) or '') for L in sl)   # a parlay counts on the day of its last game

    def report(dates=None):
        """The Model record report for these game days (None = every day)."""
        keep = (lambda r: True) if dates is None else (lambda r: r.get('date') in dates)
        groups = []

        def grp(name, x):
            x = [r for r in x if keep(r)]
            if not x: return
            w = sum(r['won'] for r in x); u = sum(r['units'] for r in x)
            groups.append(dict(group=name, bets=len(x), won=w, lost=len(x) - w, hit=w / len(x), exp_hit=sum(r['p'] for r in x) / len(x),
                               units=round(u, 2), roi=u / len(x)))
        grp('All picks', rows)
        for mk in dict.fromkeys(MKT.values()): grp(mk, [r for r in rows if r['mkt'] == mk])
        for c in sorted({r['cat'] for r in rows}): grp(f'{c} picks', [r for r in rows if r['cat'] == c])
        grp('Off-market legs (a book off the other books\' number, soft side)', orows)
        for b in ('Fanatics', 'DraftKings', 'FanDuel'): grp(f'Off-market legs at {b}', [r for r in orows if r['book'] == b])
        pick_groups, groups = groups, []
        for mode, name in PZ.MODES:
            star, every = plegs[mode]
            grp(f'{name}: ★ suggestion legs', list(star.values()))
            grp(f'{name}: every suggested leg', list(every.values()))
            grp(f'{name}: alt-line legs', [r for r in every.values() if r['alt']])
            grp(f'{name}: main-line legs', [r for r in every.values() if not r['alt']])
        f = lambda xs: [r for r in xs if keep(r)]
        cal = CAL.sections(
            ('Moneyline picks', f(ml), 'The team the board gave the better chance to win, every game, at the first Fanatics price saved before kickoff (DraftKings through week 11, or when Fanatics has none).', True),
            ('Spreads and totals', f([r for r in cr if r['kind'] == 'Game' and '-ml-' not in r['id']]), "The board's categorized spread and total picks.", True),
            ('Yards and receptions', f([r for r in cr if r['kind'] in ('Rush', 'Rec', 'Recs', 'Pass')]), "The board's categorized over/under picks on main lines.", True),
            ('Anytime TDs', f([r for r in cr if r['kind'] == 'TD']), "The board's TD picks; a TD is one-sided, so chances run the full range.", False),
            ('Alt lines', f([r for r in cr if r['kind'] == 'Milestone']), "The board's alt-line picks (Likely hit, Value).", False),
            ('Legs in suggested parlays', f(list(lg.values())), 'Every leg the Parlay builder suggested, alt lines included, as its own straight bet.', False))
        return dict(cal=cal, picks=pick_groups, legs=groups,
                    parlays=PZ.grade(LOG, graded, dates=dates, when=slip_day if dates is not None else None, logs=plogs))

    out = report()
    out.update(weeks=sorted(picks), graded=sorted({'%d_wk%02d' % _week(d) for (d, _), v in res.items() if v}))
    # the Model record's day / week / month menus; an NFL week is the NFL's own week (Thursday to Monday)
    wk = {}
    for x in _G.itertuples():
        wk.setdefault((int(x.season), int(x.week)), []).append(str(x.gameday)[:10])
    wk_of = {d: k for k, ds in wk.items() for d in ds}

    def week_of(d):
        s_, w_ = wk_of[d]; ds = sorted(wk[(s_, w_)]); a_, b_ = CAL._d(ds[0]), CAL._d(ds[-1])
        span = f'{CAL._short(a_)} – {b_.day}' if a_.month == b_.month else f'{CAL._short(a_)} – {CAL._short(b_)}'
        return f'{s_}_wk{w_:02d}', f'Week {w_} · {span}'
    dates = [r['date'] for r in rows + ml + cr + list(lg.values()) if r.get('date') in wk_of]
    for day, f in plogs.items():   # a graded parlay counts on the day of its last game, which may have no other graded bet
        for m in json.load(open(f)).values():
            for slips in m['slips'].values():
                for sl in slips:
                    rs = [graded.get((day, L['id'])) for L in sl]
                    if ('loss' in rs or all(rs)) and slip_day(day, sl) in wk_of: dates.append(slip_day(day, sl))
    out['by_period'] = CAL.by_period(dates, report, week_of)
    # the Simulation tab's predicted final scores from the last odds snapshot before each kickoff (simscore.py; Thomas, 2026-11-24)
    import simscore as SS
    out['sim'] = SS.nfl_rows(_G, lambda d: CAL.period_keys(d, week_of) if d in wk_of else [])
    # every suggested slip leg by leg, for the Model record's Parlays view (parlays.history; Thomas, 2026-12-04)
    out['parlay_hist'] = PZ.history(LOG, graded, leg_key=lambda day, L: '%d_wk%02d|%s' % (_week(day) + (L['id'],)), when=slip_day,
                                    period_keys=lambda d: CAL.period_keys(d, week_of) if d in wk_of else [], logs=plogs)
    # bets still waiting on a final score, for the page's Refresh results button (calib.Pending; graded from ESPN box scores)
    since = (pd.Timestamp.now(tz='America/New_York').normalize() - pd.Timedelta(days=3)).strftime('%Y-%m-%d')
    PD = CAL.Pending(push_counts=False)
    wkey = lambda day, i: '%d_wk%02d|%s' % (_week(day) + (i,))
    gx = grade_x
    for day, ls in picks.items():
        for l in ls:
            d = day_of(day, l['game'])
            if res.get((day, l['id'])) or not d or d < since: continue
            x = gx(day, l['id'], l['game'], l['label'])
            if x is None: continue
            g = [] if l['cat'] == 'Check role' or l['kind'] == 'Milestone' else \
                [('picks', 'All picks'), ('picks', MKT.get(l['kind'], l['kind'])), ('picks', f"{l['cat']} picks")]
            cal = None
            if l['cat'] != 'Check role':
                if l['kind'] == 'Game' and '-ml-' not in l['id']: cal = ('cal', 'Spreads and totals', True, "The board's categorized spread and total picks.")
                elif l['kind'] in ('Rush', 'Rec', 'Recs', 'Pass'): cal = ('cal', 'Yards and receptions', True, "The board's categorized over/under picks on main lines.")
                elif l['kind'] == 'TD': cal = ('cal', 'Anytime TDs', False, "The board's TD picks; a TD is one-sided, so chances run the full range.")
                elif l['kind'] == 'Milestone': cal = ('cal', 'Alt lines', False, "The board's alt-line picks (Likely hit, Value).")
            PD.add_leg(wkey(day, l['id']), d, x, l['price'], l['p'], g, cal, week_of=week_of)
    LGN = 'Every leg the Parlay builder suggested, alt lines included, as its own straight bet.'
    for day, f in plogs.items():
        for mode, m in json.load(open(f)).items():
            name = PZ.MODE_NAME[mode]
            for k, slips in m['slips'].items():
                for i, sl in enumerate(slips):
                    for L in sl:
                        d = day_of(day, L['game'])
                        if res.get((day, L['id'])) or not d or d < since: continue
                        x = gx(day, L['id'], L['game'], L['label'])
                        if x is None: continue
                        g = [('legs', f'{name}: every suggested leg'), ('legs', f"{name}: {'alt' if L['id'].startswith('m-') else 'main'}-line legs")]
                        if str(m['best']) == k and i == 0: g.append(('legs', f'{name}: ★ suggestion legs'))
                        PD.add_leg(wkey(day, L['id']), d, x, L['price'], L['p'], g, ('cal', 'Legs in suggested parlays', False, LGN), week_of=week_of)
    PZ.pending(LOG, graded, PD, leg_key=lambda day, L: wkey(day, L['id']), when=slip_day, since=since, week_of=week_of, logs=plogs,
               add_leg=lambda day, L: PD.add_leg(wkey(day, L['id']), day_of(day, L['game']), gx(day, L['id'], L['game'], L['label']), L['price'], L['p'], week_of=week_of)
               if gx(day, L['id'], L['game'], L['label']) else None)
    out['pending'] = PD.out()
    return out
