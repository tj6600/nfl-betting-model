"""Grade the NBA board's logged legs against results and DraftKings closing lines.

For each slate day, the last pick log saved before the first tip-off (odds_log/nba/picks/<day>_<stamp>.csv) is the set of bets as offered.
  * Result: props from the box score (a player who doesn't play is void), game legs from the final score.
    Profit is in units at the logged price (DraftKings, or the board's book: Fanatics first from 2026-11-24) (1 unit risked per leg).
  * Closing line value: the last DraftKings snapshot of that day taken after the pick log (props_<day>_*.json,
    games_*.json). A leg "beat the close" when the line moved its way (Over: line went up; Under: down; spread:
    the team's number got worse) or, at the same line, its no-vig chance rose by 0.5 pts or more.
Writes odds_log/nba/grade_report.json and grade_report.md.

python scripts/nba_grade.py      # run after python scripts/nba_board.py --update (needs the box scores)
"""
import sys, os, glob, json; sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..'))
import numpy as np, pandas as pd
from nbamodel import data as D, odds as O

BOOK = 'DraftKings'
G, P, S = D.load()
P = P.copy(); P['pra'] = P.pts + P.reb + P.ast


def dec(a): return 1 + a / 100 if a > 0 else 1 + 100 / -a
def imp(a): return 1 / dec(a)
def stamp_of(f): return f.rsplit('_', 1)[-1].replace('.json', '').replace('.csv', '')


def closing_props(day, after):
    fs = [f for f in sorted(glob.glob(os.path.join(O.DIR, f'props_{day}_*.json'))) if stamp_of(f) > after]
    if not fs: return None
    R = O.prop_rows(json.load(open(fs[-1])))
    return R[R.book == BOOK] if len(R) else None


def closing_games(day, after):
    fs = [f for f in sorted(glob.glob(os.path.join(O.DIR, 'games_*.json'))) if stamp_of(f) > after]
    out = None
    for f in fs[::-1]:
        R = O.game_rows(json.load(open(f)))
        if len(R):
            R['day'] = pd.to_datetime(R.tip).dt.tz_convert('America/New_York').dt.date.astype(str)
            R = R[(R.day == day) & (R.book == BOOK)]
            if len(R): out = R; break
    return out


def nv_side(q, side):
    a = q[q.side == side]; b = q[q.side != side]
    if not len(a) or not len(b): return None
    return imp(a.price.iloc[0]) / (imp(a.price.iloc[0]) + imp(b.price.iloc[0]))


key = lambda s: s.str.lower().str.replace(r'[^a-z]', '', regex=True).str.replace(r'(jr|sr|ii|iii|iv)$', '', regex=True)
# the log each day is graded from: the last one saved before the day's first tip-off (nbamodel/odds.py graded_logs; it was the
# earliest log of the day until 2026-11-24)
logs = O.graded_logs('picks')
PLOGS = O.graded_logs('parlays')
rows = []


def _gap_of(l):
    """Our model's chance minus the book's no-vig chance (pm - pb), or None when the log has no model chance."""
    pm, pb = getattr(l, 'pm', None), getattr(l, 'pb', None)
    return round(float(pm) - float(pb), 4) if pd.notna(pm) and pd.notna(pb) else None


names = P.drop_duplicates('pid').set_index('pid').name
PROP = ('pts', 'reb', 'ast', 'fg3m', 'pra')


def _jobs():
    """(day, log, keep, extra) to grade. keep(l) picks the log's rows; extra=True rows only feed leg_results.json.
    The record grades each day's graded log (the last before the first tip). When an early tip came before the props were
    posted (Christmas 2026: noon tip, 2:47 PM board), a game with no player props in that log takes them from the first later
    log saved before that game's own tip, so its props are graded as shown (Thomas, 2026-12-26). Every other log of the day
    is graded too, but only for leg_results.json, so Parlays tab / Bank / Multi slips picked from any board get a result."""
    by = {}
    for f in sorted(glob.glob(os.path.join(O.DIR, 'picks', '*.csv'))):
        by.setdefault(os.path.basename(f)[:10], []).append(f)
    for day, f in logs.items():
        yield day, f, None, False
        G0 = pd.read_csv(f, usecols=['gid', 'market'])
        have = set(G0[G0.market.isin(PROP)].gid)
        taken = set()
        for f2 in by.get(day, []):
            if f2 == f: continue
            t2 = pd.to_datetime(stamp_of(f2), format='%Y-%m-%dT%H%MZ', utc=True)
            tips = {r.game_id: pd.Timestamp(r.tip).tz_localize('America/New_York') for r in G[G.date.astype(str) == day].itertuples() if isinstance(r.tip, str)}
            L2 = pd.read_csv(f2, usecols=['gid', 'market'])
            fill = {g for g in set(L2[L2.market.isin(PROP)].gid) - have - taken if g in tips and tips[g] > t2}
            taken |= fill
            if fill: yield day, f2, (lambda l, fill=fill: l.gid in fill and l.market in PROP), False
            yield day, f2, (lambda l, fill=fill: not (l.gid in fill and l.market in PROP)), True


extra_rows, _seen = [], set()
for day, f, keep, extra in _jobs():
    L = pd.read_csv(f); st = stamp_of(f)
    cp = closing_props(day, st); cg = closing_games(day, st)
    if cp is not None and len(cp): cp = cp.assign(k=key(cp.player))
    for l in L.itertuples():
        if keep is not None and not keep(l): continue
        if extra and (day, l.id) in _seen: continue
        _seen.add((day, l.id))
        r = dict(day=day, id=l.id, kind=l.kind, label=l.label, price=l.price, p=l.p, edge=l.edge, cat=l.cat if isinstance(l.cat, str) else '',
                 suggested=bool(l.suggested), flagged=bool(l.flagged), result=None, profit=None, clv=None, nv_move=None, close_line=None,
                 gid=l.gid, game=l.game, market=l.market, side=l.side, line=l.line, pid=l.pid, alt=bool(getattr(l, 'alt', False) == True), pre=True,
                 gap=_gap_of(l))
        g = G[G.game_id == l.gid]
        if len(g) and isinstance(g.tip.iloc[0], str):   # a log written after tip-off knows how the game started: not a pick
            r['pre'] = pd.Timestamp(g.tip.iloc[0]).tz_localize('America/New_York') > pd.to_datetime(st, format='%Y-%m-%dT%H%MZ', utc=True)
        if l.market in ('pts', 'reb', 'ast', 'fg3m', 'pra'):
            pr = P[(P.game_id == l.gid) & (P.pid == l.pid)]
            if len(g):
                if not len(pr) or pr.dnp.iloc[0] or not (pr['min'].iloc[0] > 0):
                    r['result'] = 'void'
                else:
                    a = float(pr[l.market].iloc[0])
                    r['result'] = 'push' if a == l.line else ('win' if (a > l.line) == (l.side == 'Over') else 'loss')
            if cp is not None and len(cp) and not bool(getattr(l, 'alt', False) == True):   # alt rungs have no closing main line to compare
                q = cp[(cp.k == key(pd.Series([names.get(l.pid, '')])).iloc[0]) & (cp.stat == l.market)]
                if len(q):
                    cl = q.point.mode().iloc[0]; r['close_line'] = float(cl)
                    if cl != l.line:
                        r['clv'] = 'beat' if (cl > l.line) == (l.side == 'Over') else 'lost'
                    else:
                        nv0 = l.pb if l.pb == l.pb else None
                        nv1 = nv_side(q[q.point == cl], l.side)
                        if nv0 is not None and nv1 is not None:
                            r['nv_move'] = round((nv1 - nv0) * 100, 1)
                            r['clv'] = 'beat' if nv1 - nv0 >= 0.005 else 'lost' if nv0 - nv1 >= 0.005 else 'flat'
        else:
            if len(g):
                g = g.iloc[0]; home = g.home; m = (g.hs - g.as_) * (1 if l.side == home else -1)
                if l.market == 'spread':
                    v = m + l.line
                elif l.market == 'total':
                    v = (g.hs + g.as_ - l.line) * (1 if l.side == 'Over' else -1)
                else:
                    v = m
                r['result'] = 'push' if v == 0 else 'win' if v > 0 else 'loss'
            if cg is not None:
                gg = G[G.game_id == l.gid]
                if len(gg):
                    h, a_ = gg.home.iloc[0], gg.away.iloc[0]
                else:
                    sc = S[S.game_id == l.gid]; h, a_ = (sc.home.iloc[0], sc.away.iloc[0]) if len(sc) else (None, None)
                mk = {'spread': 'spreads', 'total': 'totals', 'moneyline': 'h2h'}[l.market]
                q = cg[(cg.home == h) & (cg.away == a_) & (cg.market == mk)]
                qs = q[q.side == l.side]
                if len(qs):
                    cl = qs.point.iloc[0]
                    if l.market != 'moneyline' and cl == cl and cl != l.line:
                        r['close_line'] = float(cl)
                        good = cl < l.line if (l.market == 'spread') else ((cl > l.line) == (l.side == 'Over'))
                        r['clv'] = 'beat' if good else 'lost'
                    else:
                        nv0 = l.pb if l.pb == l.pb else None
                        nv1 = nv_side(q if l.market == 'moneyline' else q[q.point.abs() == abs(l.line)] if l.market == 'spread' else q[q.point == l.line], l.side)
                        if nv0 is not None and nv1 is not None:
                            r['nv_move'] = round((nv1 - nv0) * 100, 1)
                            r['clv'] = 'beat' if nv1 - nv0 >= 0.005 else 'lost' if nv0 - nv1 >= 0.005 else 'flat'
        if r['result'] in ('win', 'loss', 'push'):
            r['profit'] = round(dec(l.price) - 1, 3) if r['result'] == 'win' else -1.0 if r['result'] == 'loss' else 0.0
        (extra_rows if extra else rows).append(r)

R = pd.DataFrame(rows)
os.makedirs(O.DIR, exist_ok=True)
R.to_csv(os.path.join(O.DIR, 'graded_legs.csv'), index=False)


def summ(d, name):
    g = d[d.result.isin(['win', 'loss', 'push'])]
    c = d[d.clv.isin(['beat', 'lost', 'flat'])]
    w, lo = int((g.result == 'win').sum()), int((g.result == 'loss').sum())
    return dict(group=name, bets=int(len(g)), won=w, lost=lo, hit=round(w / max(1, w + lo), 3), units=round(float(g.profit.sum()), 2),
                roi=round(float(g.profit.sum()) / max(1, len(g)), 3), exp_hit=round(float(g.p.mean()), 3) if len(g) else None,
                clv_n=int(len(c)), beat=round(float((c.clv == 'beat').mean()), 3) if len(c) else None,
                lost_clv=round(float((c.clv == 'lost').mean()), 3) if len(c) else None)


import parlays as PZ
import calib as CAL
# shadow test (Thomas, 2026-12-03): legs where our own model rates the leg 3+ pts above the book's no-vig chance. Logged legs Nov 24-Dec 1:
# 673 hit 62% (book said 58%), about +1% ROI vs -4.5% for every leg. Record only; suggestions are unchanged until it holds up.
# Counted from 2026-11-24, when the board switched to the book's chances (before that the model's gaps were anti-signal: Nov 11-17).
GAP_NAME, GAP_MIN, GAP_SINCE, CMP_NAME = 'Model 3+ pts above book (shadow)', 0.03, '2026-11-24', 'Every unflagged leg since Nov 24 (compare)'
_cmp = lambda r: r['day'] >= GAP_SINCE and not r['flagged']
_gap = lambda r: _cmp(r) and r.get('gap') is not None and r['gap'] == r['gap'] and r['gap'] >= GAP_MIN
_res = {(r['day'], r['id']): r['result'] for r in rows if r['result']}


def report(days=None):
    """The Model record report for these slate days (None = every day): groups, calibration sections, parlays."""
    R = pd.DataFrame([r for r in rows if days is None or r['day'] in days])
    rep = {'days': sorted(logs) if days is None else sorted(days), 'groups': []}
    if len(R):
        clean = R[~R.flagged]
        rep['groups'] = [summ(R[R.cat == 'Value'], 'Value legs'), summ(R[R.suggested], 'Suggested-parlay legs'),
                         summ(clean[clean.edge >= 0], 'All +edge legs'), summ(R[R.edge < 0], 'Negative-edge legs (control)'),
                         summ(R[[_gap(r) for r in R.to_dict('records')]], GAP_NAME), summ(R[[_cmp(r) for r in R.to_dict('records')]], CMP_NAME)]
        rep['by_kind'] = [summ(R[(R.cat == 'Value') & (R.kind == k)], k) for k in sorted(R.kind.unique()) if ((R.cat == 'Value') & (R.kind == k)).any()]
    if len(R) and days is None:
        _g = R[R.result.isin(['win', 'loss'])]
        rep['calibration'] = PZ.calibration(_g.p.tolist(), (_g.result == 'win').astype(int).tolist())
    # calibration by leg type: the side the board favored, logged before tip-off, graded at the logged DraftKings price
    _c = [dict(r, p=float(r['p']), won=r['result'] == 'win', units=r['profit']) for r in rows
          if r['result'] in ('win', 'loss') and r['pre'] and (days is None or r['day'] in days)]
    _main = [r for r in _c if not r['alt']]
    _side = lambda r: (r['day'], r['gid'], r['market'], r['pid'] if r['pid'] == r['pid'] else 0, abs(r['line']) if r['market'] == 'spread' else r['line'] if r['market'] != 'moneyline' else 0)
    _fav = CAL.favored(_main, _side)
    rep['cal_sections'] = CAL.sections(
        ('Moneyline picks', [r for r in _fav if r['market'] == 'moneyline'], 'The team the board gave the better chance to win, every game.', True),
        ('Spreads', [r for r in _fav if r['market'] == 'spread'], 'The side the board favored on each DraftKings spread.', True),
        ('Totals', [r for r in _fav if r['market'] == 'total'], 'Over or Under, whichever the board favored.', True),
        *[(k, [r for r in _fav if r['kind'] == k], 'Over or Under on the main DraftKings line, whichever the board favored.', True)
          for k in ['Points', 'Rebounds', 'Assists', 'Threes', 'Pts+Reb+Ast']],
        ('Alt lines', [r for r in _c if r['alt']], 'Every alt-line rung offered as a parlay leg (overs only, so chances run the full range).', False))
    rep['parlays'] = PZ.grade(O.DIR, _res, dates=days, logs=PLOGS)
    return rep


rep = report()
# the Model record's day / week / month menus: the same report for each slate day, week and month with graded bets
rep['by_period'] = CAL.by_period([r['day'] for r in rows if r['result'] in ('win', 'loss', 'push')], report)
# the Simulation tab's predicted final scores from each graded log's lines, against the finals (simscore.py; Thomas, 2026-11-24)
import simscore as SS
rep['sim'] = SS.nba_rows(logs, CAL.period_keys)
# every suggested slip leg by leg, for the Model record's Parlays view (parlays.history; Thomas, 2026-12-04)
rep['parlay_hist'] = PZ.history(O.DIR, _res, period_keys=CAL.period_keys, logs=PLOGS)
# bets still waiting on a result: the page's Refresh results button grades them from ESPN box scores (calib.Pending)
import datetime as _dt
_since = (pd.Timestamp.now(tz='America/New_York').normalize() - pd.Timedelta(days=3)).strftime('%Y-%m-%d')
PD = CAL.Pending(push_counts=True)
_KIND = ['Points', 'Rebounds', 'Assists', 'Threes', 'Pts+Reb+Ast']
_NOTE = {'moneyline': ('Moneyline picks', 'The team the board gave the better chance to win, every game.'),
         'spread': ('Spreads', 'The side the board favored on each DraftKings spread.'), 'total': ('Totals', 'Over or Under, whichever the board favored.')}


def _grade_x(r):
    away, home = str(r['game']).split(' @ ')
    if r['market'] in ('moneyline', 'spread', 'total'):
        return dict(ev=str(r['gid']), m={'moneyline': 'ml', 'spread': 'sp', 'total': 'tot'}[r['market']],
                    sd=r['side'] if r['market'] == 'total' else ('home' if r['side'] == home else 'away'), ln=None if r['line'] != r['line'] else float(r['line']))
    return dict(ev=str(r['gid']), m='stat', st=r['market'], sd=r['side'], ln=float(r['line']), pid=str(int(r['pid'])))


_side = lambda r: (r['day'], r['gid'], r['market'], r['pid'] if r['pid'] == r['pid'] else 0, abs(r['line']) if r['market'] == 'spread' else r['line'] if r['market'] != 'moneyline' else 0)
_wait = [r for r in rows if r['result'] is None and r['day'] >= _since]
_wfav = {id(r) for r in CAL.favored([r for r in _wait if r['pre'] and not r['alt']], _side)}
for r in _wait:
    g = [('by_kind', r['kind'])] if r['cat'] == 'Value' else []
    if r['cat'] == 'Value': g.append(('groups', 'Value legs'))
    if r['suggested']: g.append(('groups', 'Suggested-parlay legs'))
    if not r['flagged'] and r['edge'] >= 0: g.append(('groups', 'All +edge legs'))
    if r['edge'] < 0: g.append(('groups', 'Negative-edge legs (control)'))
    if _gap(r): g.append(('groups', GAP_NAME))
    if _cmp(r): g.append(('groups', CMP_NAME))
    cal = None
    if r['pre'] and r['alt']:
        cal = ('cal_sections', 'Alt lines', False, 'Every alt-line rung offered as a parlay leg (overs only, so chances run the full range).')
    elif r['pre'] and id(r) in _wfav:
        if r['market'] in _NOTE: cal = ('cal_sections', _NOTE[r['market']][0], True, _NOTE[r['market']][1])
        elif r['kind'] in _KIND: cal = ('cal_sections', r['kind'], True, 'Over or Under on the main DraftKings line, whichever the board favored.')
    PD.add_leg(f"{r['day']}|{r['id']}", r['day'], _grade_x(r), r['price'], r['p'], g, cal)
_byid = {(r['day'], r['id']): r for r in rows}
PZ.pending(O.DIR, _res, PD, since=_since, logs=PLOGS,
           add_leg=lambda day, L: PD.add_leg(f"{day}|{L['id']}", day, _grade_x(_byid[(day, L['id'])]), L['price'], L['p']) if (day, L['id']) in _byid else None)
rep['pending'] = PD.out()
# leg results for the Bank Builder record (bank.py)
_lr = {}
for r in extra_rows + rows:   # the record's own rows win when a leg id is in both
    if r['result']: _lr.setdefault(r['day'], {})[r['id']] = r['result']
json.dump(_lr, open(os.path.join(O.DIR, 'leg_results.json'), 'w'))
json.dump(rep, open(os.path.join(O.DIR, 'grade_report.json'), 'w'), indent=1)
try:   # AI read shadow record (airead.py): plain chance vs AI chance on the legs it changed
    import airead as AI
    print('AI read shadow record (NBA):', AI.grade_logs('nba', logs, _lr, base='pm')['all'])
except Exception as _e:
    print('AI read record skipped:', _e)
md = [f"# NBA pick grading ({', '.join(rep['days'])})", '', '| Group | Bets | W-L | Hit | Expected | Units | ROI | CLV checked | Beat close | Lost to close |', '|---|---|---|---|---|---|---|---|---|---|']
for s in rep['groups'] + rep.get('by_kind', []):
    md.append(f"| {s['group']} | {s['bets']} | {s['won']}-{s['lost']} | {s['hit']:.1%} | {s['exp_hit'] if s['exp_hit'] is None else format(s['exp_hit'], '.1%')} | {s['units']:+.2f} | {s['roi']:+.1%} | {s['clv_n']} | "
              f"{'' if s['beat'] is None else format(s['beat'], '.0%')} | {'' if s['lost_clv'] is None else format(s['lost_clv'], '.0%')} |")
if rep['parlays']['groups']:
    md += ['', '## Suggested parlays', '', '| Group | Parlays | W-L | Hit | Expected | Units | ROI |', '|---|---|---|---|---|---|---|']
    md += [f"| {s['group']} | {s['bets']} | {s['won']}-{s['lost']} | {s['hit']:.1%} | {s['exp_hit']:.1%} | {s['units']:+.2f} | {s['roi']:+.1%} |" for s in rep['parlays']['groups']]
open(os.path.join(O.DIR, 'grade_report.md'), 'w').write('\n'.join(md) + '\n')
print('\n'.join(md))
