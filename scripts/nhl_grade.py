"""Grade logged NHL board legs (odds_log/nhl/picks/<day>_<stamp>.csv) against results.

Uses the earliest log of each day, at the DraftKings price it showed, 1 unit per leg.
Game legs grade from final scores (overtime and shootouts count); props grade from box scores, and a player who
doesn't play is void. Writes odds_log/nhl/grade_report.json for the board's Model record tab.

  python scripts/nhl_grade.py
"""
import os, sys, glob, json
sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..'))
import numpy as np, pandas as pd
from nhlmodel import data as D, odds as O

ROOT = os.path.join(os.path.dirname(__file__), '..')


def dec(a): return 1 + a / 100 if a > 0 else 1 + 100 / -a


TRACK = 'Tracked only: away underdog +1.5 (moneyline +100 to +140)'


def awdog(L, alt):
    """Main +1.5 puck line legs on an away underdog priced +100 to +140 on the moneyline in the same log.
    Tracked, never suggested (Thomas, 2026-12-09): 71.6% vs 68.8% break-even over ~520 DK closing-line games, likely luck."""
    ml = {(r.gid, r.side): r.price for r in L[L.market == 'moneyline'].itertuples()}
    away = L.game.astype(str).str.split(' @ ').str[0]
    mlp = pd.Series([ml.get((g, sd)) for g, sd in zip(L.gid, L.side)], index=L.index, dtype=float)
    return (L.market == 'puckline') & ~alt & (L.line == 1.5) & (L.side == away) & mlp.between(100, 140)


TRACK_B2B = 'Tracked only: Under when the home team played yesterday'
TRACK_DOGU = 'Tracked: big-underdog shooters, main shots Unders'
TRACK_DOGO = 'Tracked: big-underdog shooters, shots Overs (kept out of suggestions)'


def home_b2b(L, games, day):
    """Game total Unders when the home team also played the day before. Tracked, never suggested (Thomas, 2026-12-09):
    59.5% vs 52% break-even, +22.8 units over 148 DK closing-line games in 2025-26 + 2026-27, about 1.8 standard errors."""
    prev = (pd.Timestamp(day) - pd.Timedelta(days=1)).strftime('%Y-%m-%d')
    g = games[games.game_date == prev]
    played = set(g.home) | set(g.away)
    home = L.game.astype(str).str.split(' @ ').str[1]
    return (L.market == 'total') & (L.side == 'Under') & home.isin(played)


def big_dog(L, alt):
    """Shots legs for a skater whose team the same log gave under 42% to win (scripts/nhl_board.py dog_adjust, 2026-12-09)."""
    ml = {(r.gid, r.side): r.p for r in L[L.market == 'moneyline'].itertuples()}
    team = L['team'] if 'team' in L else pd.Series(None, index=L.index)
    q = pd.Series([ml.get((g, t)) for g, t in zip(L.gid, team)], index=L.index, dtype=float)
    dog = (L.market == 'sog') & (q < 0.42)
    return dog & (L.side == 'Under') & ~alt, dog & (L.side == 'Over')


def slip_legs(games, sk, go, results):
    """Results for Parlays tab legs (odds_log/nhl/parlays_win) that no graded pick log has: weekend matinees start before the
    4:13 PM log, so the morning page's slips for them were never graded (Thomas, 2026-12-26). Each leg is graded from its
    own id and label: moneyline, puck line ("DET +1.5"), total ("Over 5.5 goals"), shots and saves ("Under 1.5 shots", alt "2+")."""
    import re
    out = {}
    for f in sorted(glob.glob(os.path.join(O.DIR, 'parlays_win', '*.json'))):
        day = os.path.basename(f)[:10]
        for m in json.load(open(f))['modes'].values():
            for ss in list((m.get('opts') or {}).values()) + [[x] for x in m['slips'].values()]:
                for s in ss:
                    for L in s:
                        k = (day, L['id'])
                        if k in results or k in out: continue
                        r = _grade_leg(L, day, games, sk, go, re)
                        if r: out[k] = r
    return out


def _grade_leg(L, day, games, sk, go, re):
    try:
        away, home = L['game'].split(' @ ')
        g = games[(games.game_date == day) & (games.home == home) & (games.away == away)]
        if not len(g): return None
        g = g.iloc[0]; hs, as_ = g.home_score, g.away_score
        if hs != hs: return None
        lid, lab = L['id'], L['label']
        mg = lambda t: (hs - as_) if t == home else (as_ - hs)
        num = lambda: float(re.findall(r'[-+]?\d+(?:\.\d+)?', lab.split('+')[0] if lid.split('-')[-1].startswith('alt') else lab)[-1])
        if '-ml-' in lid:
            return 'win' if mg(lid.rsplit('-', 1)[1]) > 0 else 'loss'
        if '-pl-' in lid:
            v = mg(lid.rsplit('-', 1)[1]) + float(re.findall(r'[-+]\d+(?:\.\d+)?', lab)[-1])
            return 'push' if v == 0 else 'win' if v > 0 else 'loss'
        if '-to-' in lid:
            t = hs + as_ - num(); over = lid.endswith('Over')
            return 'push' if t == 0 else 'win' if (t > 0) == over else 'loss'
        m = re.match(r'^(\d+)-(sog|sv)-(Over|Under|alt(\d+))$', lid)
        if not m: return None
        pid, mk, side = int(m.group(1)), m.group(2), m.group(3)
        src, col = (sk, 'sog') if mk == 'sog' else (go, 'saves')
        b = src[(src.game_id == g.game_id) & (src.player_id == pid)]
        if not len(b) or (mk == 'sv' and not bool(b.starter.iloc[0])): return 'void'
        v = float(b[col].iloc[0])
        if side.startswith('alt'): return 'win' if v >= int(m.group(4)) else 'loss'
        line = num()
        return 'push' if v == line else 'win' if (v > line) == (side == 'Over') else 'loss'
    except Exception:
        return None


def main():
    games, sk, go, tg = D.load()
    logs = {}
    for f in sorted(glob.glob(os.path.join(O.DIR, 'picks', '*.csv'))):
        day = os.path.basename(f)[:10]
        logs.setdefault(day, f)
    rows, results, wait = [], {}, []
    for day, f in logs.items():
        L = pd.read_csv(f)
        # the lean is the side of each bet with the bigger edge (both sides are logged)
        L['key'] = L.gid.astype(str) + '|' + L.market.astype(str) + '|' + L.pid.fillna(0).astype(int).astype(str)
        alt = L['alt'].fillna(False).astype(bool) if 'alt' in L else pd.Series(False, index=L.index)
        L['key'] = L['key'] + alt.map({True: '|alt', False: ''})
        L['lean'] = (L.edge == L.groupby('key').edge.transform('max')) & ~alt   # alt rungs are parlay legs, not leans
        L['awdog'] = awdog(L, alt)
        L['hb2b'] = home_b2b(L, games, day)
        L['dogu'], L['dogo'] = big_dog(L, alt)
        g = games[games.game_date == day]
        for l in L.itertuples():
            home, away = l.game.split(' @ ')[1], l.game.split(' @ ')[0]
            m = g[(g.home == home) & (g.away == away)] if len(g) else g
            if not len(m):   # no final score yet: the page's Refresh results button can grade it from ESPN
                wait.append(dict(day=day, id=l.id, kind=l.kind, lean=bool(l.lean), cat=l.cat if isinstance(l.cat, str) else '', pick=bool(getattr(l, 'pick', False)),
                                 price=l.price, p=l.p, edge=l.edge, gid=l.gid, game=l.game, market=l.market, side=l.side, line=l.line,
                                 pid=l.pid if l.pid == l.pid else 0, label=l.label, alt=bool(alt.loc[l.Index]), awdog=bool(l.awdog),
                                 hb2b=bool(l.hb2b), dogu=bool(l.dogu), dogo=bool(l.dogo)))
                continue
            m = m.iloc[0]
            res = None
            hs, as_ = m.home_score, m.away_score
            if l.market == 'moneyline':
                res = (hs > as_) if l.side == home else (as_ > hs)
            elif l.market == 'puckline':
                mg = (hs - as_) if l.side == home else (as_ - hs)
                res = mg + l.line > 0
            elif l.market == 'total':
                t = hs + as_
                res = None if t == l.line else (t > l.line) == (l.side == 'Over')
            elif l.market in ('sog', 'saves'):
                src = sk if l.market == 'sog' else go
                col = 'sog' if l.market == 'sog' else 'saves'
                b = src[(src.game_id == m.game_id) & (src.player_id == l.pid)]
                if not len(b) or (l.market == 'saves' and not bool(b.starter.iloc[0])):
                    results[(day, l.id)] = 'void'
                    continue   # void: didn't play (or didn't start)
                v = float(b[col].iloc[0])
                res = (v > l.line) == (l.side == 'Over')
            if res is None:
                results[(day, l.id)] = 'push'
                continue
            results[(day, l.id)] = 'win' if res else 'loss'
            rows.append(dict(day=day, kind=l.kind, lean=bool(l.lean), cat=l.cat if isinstance(l.cat, str) else '', pick=bool(getattr(l, 'pick', False)),
                             flagged=bool(l.flagged), price=l.price, p=l.p, edge=l.edge, won=bool(res), units=(dec(l.price) - 1) if res else -1.0,
                             gid=l.gid, market=l.market, line=l.line, pid=l.pid if l.pid == l.pid else 0, alt=bool(alt.loc[l.Index]),
                             awdog=bool(l.awdog), hb2b=bool(l.hb2b), dogu=bool(l.dogu), dogo=bool(l.dogo)))
    import parlays as PZ
    import calib as CAL
    ALL = pd.DataFrame(rows)

    def report(days=None):
        """The Model record report for these game days (None = every day)."""
        R = ALL if days is None or not len(ALL) else ALL[ALL.day.isin(days)].copy()
        out = dict(days=sorted(R.day.unique().tolist()) if len(R) else [], groups=[])
        if len(R):
            def grp(name, x):
                if not len(x): return
                out['groups'].append(dict(group=name, bets=int(len(x)), won=int(x.won.sum()), lost=int((~x.won).sum()), hit=float(x.won.mean()),
                                          exp_hit=float(x.p.mean()), units=round(float(x.units.sum()), 2), roi=float(x.units.mean())))
            # leans count only when the board saw an edge (Thomas, 2026-11-16: most logged leans had none, so they weren't real picks)
            R['plus'] = R.lean & (R.edge > 0)
            props = R[R.plus & R.kind.isin(['Shots on goal', 'Saves'])]
            grp('Board winner picks', R[R.pick])
            grp('Value legs', R[R.cat == 'Value'])
            grp('Prop leans with an edge (shots + saves)', props)
            for k in ['Shots on goal', 'Saves', 'Puck line', 'Total']:
                grp(f'{k} leans with an edge', R[R.plus & (R.kind == k)])
            grp(TRACK, R[R.awdog])
            grp(TRACK_B2B, R[R.hb2b])
            grp(TRACK_DOGU, R[R.dogu])
            grp(TRACK_DOGO, R[R.dogo])
            last = R.day.max()
            lp = props[props.day == last]; lw = R[R.pick & (R.day == last)]
            out['latest_day'] = dict(day=last, props_won=int(lp.won.sum()), props_lost=int((~lp.won).sum()),
                                     picks_won=int(lw.won.sum()), picks_lost=int((~lw.won).sum()))
        if len(R) and days is None: out['calibration'] = PZ.calibration(R.p.tolist(), R.won.astype(int).tolist())
        # calibration by leg type: the side the board favored (the board only logs games not yet started), at the logged DraftKings price
        if len(R):
            rr = R.to_dict('records')
            main = [r for r in rr if not r['alt']]
            fav = CAL.favored(main, lambda r: (r['day'], r['gid'], r['market'], r['pid'], abs(r['line']) if r['market'] == 'puckline' else r['line'] if r['market'] != 'moneyline' else 0))
            out['cal_sections'] = CAL.sections(
                ('Moneyline picks', [r for r in fav if r['market'] == 'moneyline'], 'The team the board gave the better chance to win, every game (overtime and shootouts count).', True),
                ('Puck lines', [r for r in fav if r['market'] == 'puckline'], 'The side the board favored on each DraftKings puck line.', True),
                ('Totals', [r for r in fav if r['market'] == 'total'], 'Over or Under, whichever the board favored.', True),
                ('Shots on goal', [r for r in fav if r['market'] == 'sog'], 'Over or Under on the main DraftKings line, whichever the board favored.', True),
                ('Saves', [r for r in fav if r['market'] == 'saves'], 'Over or Under on the main DraftKings line, whichever the board favored.', True),
                ('Alt lines', [r for r in rr if r['alt']], 'Every alt-line rung offered as a parlay leg (overs only, so chances run the full range).', False))
        out['parlays'] = PZ.grade(O.DIR, results, dates=days)
        return out

    out = report()
    # the Model record's day / week / month menus: the same report for each game day, week and month with graded bets
    out['by_period'] = CAL.by_period(ALL.day.tolist() if len(ALL) else [], report)
    # the Simulation tab's predicted final scores from each graded log's lines, against the finals (simscore.py; Thomas, 2026-11-24)
    import simscore as SS
    out['sim'] = SS.nhl_rows(logs, games, CAL.period_keys)
    # every suggested slip leg by leg, for the Model record's Parlays view (parlays.history; Thomas, 2026-12-04)
    out['parlay_hist'] = PZ.history(O.DIR, results, period_keys=CAL.period_keys)
    # bets still waiting on a result, for the page's Refresh results button (calib.Pending; graded from ESPN box scores)
    since = (pd.Timestamp.now(tz='America/New_York').normalize() - pd.Timedelta(days=3)).strftime('%Y-%m-%d')
    PD = CAL.Pending(push_counts=False)
    POS = sk.drop_duplicates('player_id', keep='last').set_index('player_id').position.to_dict()
    W = [r for r in wait if r['day'] >= since]

    def gx(r):
        away, home = r['game'].split(' @ ')
        if r['market'] in ('moneyline', 'puckline', 'total'):
            return dict(ev=str(abs(int(r['gid']))), m={'moneyline': 'ml', 'puckline': 'sp', 'total': 'tot'}[r['market']],
                        sd=r['side'] if r['market'] == 'total' else ('home' if r['side'] == home else 'away'), ln=None if r['line'] != r['line'] else float(r['line']))
        return dict(ev=str(abs(int(r['gid']))), m='stat', st=r['market'], sd=r['side'], ln=float(r['line']), nm=CAL.player_name(r['label']),
                    wk='G' if r['market'] == 'saves' else 'D' if POS.get(int(r['pid'])) == 'D' else 'F')   # ESPN splits forwards and defensemen
    fkey = lambda r: (r['day'], r['gid'], r['market'], r['pid'], abs(r['line']) if r['market'] == 'puckline' else r['line'] if r['market'] != 'moneyline' else 0)
    wfav = {id(r) for r in CAL.favored([r for r in W if not r['alt']], fkey)}
    SEC = {'moneyline': ('Moneyline picks', 'The team the board gave the better chance to win, every game (overtime and shootouts count).'),
           'puckline': ('Puck lines', 'The side the board favored on each DraftKings puck line.'), 'total': ('Totals', 'Over or Under, whichever the board favored.'),
           'sog': ('Shots on goal', 'Over or Under on the main DraftKings line, whichever the board favored.'),
           'saves': ('Saves', 'Over or Under on the main DraftKings line, whichever the board favored.')}
    for r in W:
        plus = r['lean'] and r['edge'] > 0
        g = []
        if r['pick']: g.append(('groups', 'Board winner picks'))
        if r['cat'] == 'Value': g.append(('groups', 'Value legs'))
        if plus and r['kind'] in ('Shots on goal', 'Saves'): g.append(('groups', 'Prop leans with an edge (shots + saves)'))
        if plus and r['kind'] in ('Shots on goal', 'Saves', 'Puck line', 'Total'): g.append(('groups', f"{r['kind']} leans with an edge"))
        if r['awdog']: g.append(('groups', TRACK))
        if r['hb2b']: g.append(('groups', TRACK_B2B))
        if r['dogu']: g.append(('groups', TRACK_DOGU))
        if r['dogo']: g.append(('groups', TRACK_DOGO))
        cal = ('cal_sections', 'Alt lines', False, 'Every alt-line rung offered as a parlay leg (overs only, so chances run the full range).') if r['alt'] else \
            ('cal_sections',) + SEC[r['market']][:1] + (True,) + SEC[r['market']][1:] if id(r) in wfav and r['market'] in SEC else None
        PD.add_leg(f"{r['day']}|{r['id']}", r['day'], gx(r), r['price'], r['p'], g, cal)
    byid = {(r['day'], r['id']): r for r in wait}
    PZ.pending(O.DIR, results, PD, since=since,
               add_leg=lambda day, L: PD.add_leg(f"{day}|{L['id']}", day, gx(byid[(day, L['id'])]), L['price'], L['p']) if (day, L['id']) in byid else None)
    out['pending'] = PD.out()
    _lr = {}   # leg results for the Bank Builder record (bank.py)
    for (d, i), r in slip_legs(games, sk, go, results).items(): _lr.setdefault(d, {})[i] = r
    for (d, i), r in results.items(): _lr.setdefault(d, {})[i] = r
    json.dump(_lr, open(os.path.join(O.DIR, 'leg_results.json'), 'w'))
    json.dump(out, open(os.path.join(O.DIR, 'grade_report.json'), 'w'), indent=1)
    try:   # AI read shadow record (airead.py): plain chance vs AI chance on the legs it changed
        import airead as AI
        print('AI read shadow record (NHL):', AI.grade_logs('nhl', logs, _lr)['all'])
    except Exception as _e:
        print('AI read record skipped:', _e)
    print(f"graded {len(ALL)} legs over {len(out['days'])} days")


if __name__ == '__main__':
    main()
