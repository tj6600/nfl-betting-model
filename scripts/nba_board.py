"""Build the NBA board (board/site/nba.html): game picks, player props, parlay builder, game logs.

  python scripts/nba_board.py [--update] [--date YYYY-MM-DD] [--no-log]

--update first adds newly finished games to nba_data/ (hoopR raw JSON; no pyarrow needed).
Prices come from the latest odds_log/nba snapshots (python -m nbamodel.odds daily = game lines + alt ladders, about 33 credits a day;
main over/under props are no longer pulled). Removed on 2026-11-18 and back on 2026-11-24 (Thomas) with book-first chances.
"""
import sys, os, json, glob, argparse, datetime as dt; sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..'))
import numpy as np, pandas as pd
from timefmt import tf
from nbamodel import data as D, games as M, props as PR, odds as O, injuries as INJ

ROOT = os.path.join(os.path.dirname(__file__), '..')
ap = argparse.ArgumentParser(); ap.add_argument('--update', action='store_true'); ap.add_argument('--date')
ap.add_argument('--no-log', action='store_true', help='rebuild the page only; save no pick or parlay log (the 9 AM grading run)')
args = ap.parse_args()
if args.update:
    D.update()
G, P, S = D.load()
G = G[G.home.isin(M.TEAMS) & G.away.isin(M.TEAMS)].sort_values('date').reset_index(drop=True)
P = P[P.team.isin(M.TEAMS)]
ET = 'America/New_York'
import parlays as PZ
# Chances are the book's own (Thomas, 2026-11-24). Live grading Nov 11-17: the model's prop chances were worse than DraftKings' in
# every stat (best blend weight 0%), its strong main-line opinions were backwards (model 65%+ hit 41-44%), and model-edge spreads
# went 5-13. "Most likely to hit" picked exactly those legs and hit 45% when it said 60%. The model still projects each player
# (props tabs, game logs) and flags; it no longer moves a chance.
MODEL_W_GAME = 0.0
MODEL_W_PROP = 0.0
import books as BK


def dec(a): return 1 + a / 100 if a > 0 else 1 + 100 / -a
def imp(a): return 1 / dec(a)


# ---------- slate ----------
gf = O.latest('games')
ev = json.load(open(gf)) if gf else []
taken = pd.Timestamp(os.path.basename(gf)[6:-5].replace('Z', '')).tz_localize('UTC').tz_convert(ET) if gf else None
GR = O.game_rows(ev) if ev else pd.DataFrame(columns=['event', 'tip', 'home', 'away', 'book', 'bkey', 'market', 'side', 'point', 'price'])
if len(GR):
    GR['day'] = pd.to_datetime(GR.tip).dt.tz_convert(ET).dt.date.astype(str)
day = args.date or (GR.day.min() if len(GR) else str(pd.Timestamp.now(tz=ET).date()))
slate = S[S.date == day][['game_id', 'date', 'tip', 'home', 'away']].copy()
slate['season'] = D.SEASON
GR = GR[GR.day == day] if len(GR) else GR

# ---------- book (Thomas prefers Fanatics, 2026-11-23): Fanatics when it prices the slate, else DraftKings ----------
# The whole board uses one book so every parlay can be placed there: Fanatics when it has moneylines for 80%+ of today's games and
# 80%+ as many alt-ladder rungs as DraftKings (same rule as the NHL board). Each leg also carries every book's price (My settings).
afile = O.latest('alt', day)
AEV = json.load(open(afile)) if afile else []
_ng = len({(r.home, r.away) for r in GR[(GR.bkey == 'fanatics') & (GR.market == 'h2h')].itertuples()}) if len(GR) else 0
_na = {b: len(O.alt_rows(AEV, b)) for b in ('fanatics', 'draftkings')}
BOOK = BK.PRIMARY if len(slate) and _ng >= 0.8 * len(slate) and (_na['draftkings'] == 0 or _na['fanatics'] >= 0.8 * _na['draftkings']) else BK.FALLBACK
BKEY = BK.KEY[BOOK]
print(f'Fanatics moneylines for {_ng} of {len(slate)} games, alt rungs Fanatics {_na["fanatics"]} vs DraftKings {_na["draftkings"]} -> board book {BOOK}')
bet_id = lambda link, sid: BK.bet_id(BKEY, link, sid)

# ---------- game model ----------
MS = M.team_missing(P)
rest_src = pd.concat([G[['game_id', 'date', 'home', 'away']], slate[['game_id', 'date', 'home', 'away']]])
r = M.Ratings().fit(G, MS, day, rest=M.rest_days(rest_src))
# who sat each team's last game (the only availability signal we have)
last_gid = P.sort_values('date').groupby('team').game_id.last()
miss = {t: MS['val'].get((g, t), 0.0) for t, g in last_gid.items()}
pf = M.player_form(P)
INJURY = INJ.latest()   # ESPN injury report; None if unreachable (then the last-game proxy is used)
if INJURY is not None:
    form = pf[~pf.dnp & (pf['min'] > 0)].sort_values('date').groupby('pid').tail(1).set_index('pid')
    form = form[form.date >= str(pd.Timestamp(day) - pd.Timedelta(days=60))[:10]]
    miss = {t: 0.0 for t in M.TEAMS}
    for pid, v in INJURY.items():
        if v['status'] == 'Out' and pid in form.index and v['team']:
            f = form.loc[pid]
            if f.mpg >= 15: miss[v['team']] += float(f.mpg * (f.gsm - M.REP))
pred = r.predict(slate, miss=miss)
outs = {}
for t, g in last_gid.items():
    q = pf[(pf.game_id == g) & (pf.team == t) & pf.dnp & ~pf.reason.fillna('').str.contains('COACH', case=False) & (pf.mpg >= 15)]
    outs[t] = [dict(name=x.name, reason=str(x.reason).title(), mpg=round(x.mpg, 1)) for x in q.itertuples()]
if INJURY is not None:   # replace the proxy with today's report: regulars listed Out
    recent_m = pf[~pf.dnp & (pf['min'] > 0)].sort_values('date').groupby('pid').tail(1).set_index('pid')
    outs = {t: [] for t in M.TEAMS}
    for pid, v in INJURY.items():
        if v['status'] == 'Out' and v['team'] and pid in recent_m.index and recent_m.loc[pid].mpg >= 15:
            outs[v['team']].append(dict(name=v['name'], reason=v['comment'], mpg=round(float(recent_m.loc[pid].mpg), 1)))

teams = r.team_table()
games, legs = [], []


def mk_leg(lid, game, kind, label, sub, price, p_model, p_book, w, flags=(), extra=None):
    p = p_model if p_book is None else w * p_model + (1 - w) * p_book
    be = imp(price)
    leg = dict(id=lid, game=game, kind=kind, label=label, sub=sub, price=int(price), p=round(float(p), 4),
               pm=round(float(p_model), 4), pb=None if p_book is None else round(float(p_book), 4),
               edge=round((p - be) * 100, 1), ev=round((p * dec(price) - 1) * 100, 1), flags=list(flags))
    if extra: leg.update(extra)
    legs.append(leg)
    return leg


for g in pred.merge(slate[['game_id', 'tip']], on='game_id').itertuples():
    gm = f'{g.away} @ {g.home}'
    q = GR[(GR.home == g.home) & (GR.away == g.away)] if len(GR) else GR
    dk = q[q.bkey == BKEY]
    row = dict(id=int(g.game_id), game=gm, home=g.home, away=g.away, tip=pd.Timestamp(g.tip).strftime(tf('%-I:%M %p')),
               start=pd.Timestamp(g.tip).tz_localize('America/New_York').tz_convert('UTC').strftime('%Y-%m-%dT%H:%M:%SZ'),
               margin=round(g.margin, 1), total=round(g.total, 1), p_home=round(g.p_home, 1), p_away=round(g.p_away, 1),
               rank_home=int(teams.reset_index(drop=True).index[teams.team.values == g.home][0]) + 1,
               rank_away=int(teams.reset_index(drop=True).index[teams.team.values == g.away][0]) + 1,
               out_home=outs.get(g.home, []), out_away=outs.get(g.away, []), legs=[])
    def pair(mkt):
        x = dk[dk.market == mkt]
        return {s.side: s for s in x.itertuples()}
    sp, to, ml = pair('spreads'), pair('totals'), pair('h2h')
    if g.home in sp and g.away in sp:
        hs, as_ = sp[g.home], sp[g.away]
        nv = imp(hs.price) / (imp(hs.price) + imp(as_.price))
        ch, _, _ = M.probs(g.margin, g.total, hs.point, 0)
        row['spread'] = float(hs.point)
        for side, s, pm, pb in [(g.home, hs, float(ch), nv), (g.away, as_, 1 - float(ch), 1 - nv)]:
            row['legs'].append(mk_leg(f'{g.game_id}-sp-{side}', gm, 'Spread', f'{side} {s.point:+g}', gm, s.price, pm, pb, MODEL_W_GAME, extra=dict(gid=int(g.game_id), market='spread', side=side, line=float(s.point), bid=bet_id(s.link, s.sid)))['id'])
    if 'Over' in to and 'Under' in to:
        o, u = to['Over'], to['Under']
        nv = imp(o.price) / (imp(o.price) + imp(u.price))
        _, po, _ = M.probs(g.margin, g.total, 0, o.point)
        row['line_total'] = float(o.point)
        for side, s, pm, pb in [('Over', o, float(po), nv), ('Under', u, 1 - float(po), 1 - nv)]:
            row['legs'].append(mk_leg(f'{g.game_id}-to-{side}', gm, 'Total', f'{side} {s.point:g}', gm, s.price, pm, pb, MODEL_W_GAME, extra=dict(gid=int(g.game_id), market='total', side=side, line=float(s.point), bid=bet_id(s.link, s.sid)))['id'])
    if g.home in ml and g.away in ml:
        h, a = ml[g.home], ml[g.away]
        nv = imp(h.price) / (imp(h.price) + imp(a.price))
        _, _, pw = M.probs(g.margin, g.total, 0, 0)
        for side, s, pm, pb in [(g.home, h, float(pw), nv), (g.away, a, 1 - float(pw), 1 - nv)]:
            row['legs'].append(mk_leg(f'{g.game_id}-ml-{side}', gm, 'Moneyline', f'{side} to win', gm, s.price, pm, pb, MODEL_W_GAME, extra=dict(gid=int(g.game_id), market='moneyline', side=side, line=None, bid=bet_id(s.link, s.sid)))['id'])
    games.append(row)

# ---------- props ----------
pfile = O.latest('props', day)
PRW = O.prop_rows(json.load(open(pfile))) if pfile else pd.DataFrame(columns=['event', 'home', 'away', 'book', 'bkey', 'stat', 'player', 'side', 'point', 'price'])
# upcoming rows: everyone who played in either of the team's last two games
recent = P.sort_values('date')
tg = recent[['team', 'game_id', 'date']].drop_duplicates().sort_values('date').groupby('team').tail(2)
cand = recent.merge(tg, on=['team', 'game_id', 'date'])
cand = cand[~cand.dnp | ~cand.reason.fillna('').str.contains('COACH', case=False)].sort_values('date').groupby('pid').tail(1)
up = []
for s in slate.itertuples():
    for t, o, h in [(s.home, s.away, True), (s.away, s.home, False)]:
        c = cand[cand.team == t]
        for x in c.itertuples():
            up.append(dict(game_id=s.game_id, season=D.SEASON, date=day, team=t, opp=o, home=h, pid=x.pid, name=x.name, pos=x.pos,
                           starter=x.starter, dnp=False, reason=None))
U = pd.DataFrame(up)
tot = {g['id']: g.get('line_total', g['total']) for g in games}
# injuries: players listed Out sit; the props model hands their production to teammates (props.SHARE, backtested)
OUT = set()
if INJURY is not None and len(U):
    OUT = {(g, i) for g, i in zip(U.game_id, U.pid) if (INJURY.get(int(i)) or {}).get('status') == 'Out'}
F = PR.features(pd.concat([P, U], ignore_index=True), G, totals=tot, out=OUT)
hist = F[F.date < day]
SP = PR.Spread().fit(hist[hist.season >= D.SEASON - 2])
FU = F[(F.date == day) & F.game_id.isin(slate.game_id)]
gone = FU[FU.absent]
FU = FU[(FU.n_prev >= 3) & (FU.m_ewm >= 10) & ~FU.apply(lambda r: (r.game_id, r.pid) in OUT, axis=1)].drop_duplicates(['game_id', 'pid'], keep='last').copy()
bn = gone.groupby(['game_id', 'team']).name.apply(lambda s: ', '.join(s)).to_dict()
FU['boost'] = [bn.get((g, t)) if v > 0 else None for g, t, v in zip(FU.game_id, FU.team, FU.vacated)]
key = lambda s: s.str.lower().str.replace(r'[^a-z]', '', regex=True).str.replace(r'(jr|sr|ii|iii|iv)$', '', regex=True)
if len(PRW):
    PRW['k'] = key(PRW.player)
# alternate lines ("25+ points", Over only) for the parlays: python -m nbamodel.odds alt
ALT = O.alt_rows(AEV, BKEY)
ALT['k'] = key(ALT.player) if len(ALT) else ''
ALT_MARGIN = 1.06    # alt lines have no Under to remove the vig; book chances are divided by an estimated 6% margin (as for NFL)
FU = FU.assign(k=key(FU.name))
gl = {g['id']: g for g in games}
# late scratches (Thomas, 2026-11-24): a regular (20+ minutes lately) ruled Out after the odds were pulled leaves his teammates'
# lines stale (the book moves them, our saved price doesn't), so their legs are flagged and stay out of suggestions. The free
# pre-tip rebuild (same odds, fresh ESPN report) is what catches these.
LATE = {}
_ost = os.path.basename(afile or gf or '')[-21:-5] if (afile or gf) else None
if INJURY is not None and _ost and day == str(pd.Timestamp.now(tz=ET).date()) == str(pd.Timestamp(_ost.replace('Z', ''), tz='UTC').tz_convert(ET).date()):
    _then = [f for f in sorted(glob.glob(os.path.join(O.DIR, 'injuries_*.json')))
             if os.path.basename(f)[9:-5] <= (pd.Timestamp(_ost.replace('Z', ''), tz='UTC') + pd.Timedelta(minutes=20)).strftime('%Y-%m-%dT%H%MZ')]
    if _then:
        _was = {pid for pid, v in INJ.parse(json.load(open(_then[-1]))).items() if v['status'] == 'Out'}
        _rm = pf[~pf.dnp & (pf['min'] > 0)].sort_values('date').groupby('pid').tail(1).set_index('pid')
        for pid, v in INJURY.items():
            if v['status'] == 'Out' and pid not in _was and v['team'] and pid in _rm.index and _rm.loc[pid].mpg >= 20:
                LATE.setdefault(v['team'], []).append(v['name'])
    if LATE: print('ruled out after the odds pull:', LATE)
# AI read (airead.py, SHADOW MODE 2026-12-02): Claude reads ESPN injury notes and team news with each player's last 3 games and
# suggests bounded minutes changes. Only an extra "AI chance" on each prop; NBA stays shadow-only. Off with no key.
import airead as AI
AIR = {'games': {}}
try:
    from nbamodel import ai_context as AIC
    if not args.no_log:
        AIR = AI.ensure('nba', str(day), AIC.games(games, FU, hist, {t: [o['name'] for o in v] for t, v in outs.items()}))
    else:
        AIR = AI.load('nba', str(day))
except Exception as _e:
    print('AI read skipped:', _e)


def ai_p(k, proj, line, aim, aia, pb, side='Over'):
    """Shadow AI chance: the props model's own (shrunk) chance with the projection scaled by the AI's minutes change. NBA props use
    the books' chance (MODEL_W_PROP = 0), so the AI is compared with the model alone (pm), not with the chance used."""
    if not aia: return {}
    po = 0.5 + 0.85 * (float(SP.p_over(k, proj * aim, line)[0]) - 0.5)
    return dict(ai_p=round(po if side == 'Over' else 1 - po, 4))


players = []
for x in FU.itertuples():
    sat = [o['name'] for o in outs.get(x.team, [])]
    flags = []
    if LATE.get(x.team): flags.append(f"Teammate ruled out after the odds were pulled ({', '.join(LATE[x.team])}): line may have moved")
    if x.days_off > 7: flags.append(f'Returning: last played {int(x.days_off)} days ago')
    inj = (INJURY or {}).get(int(x.pid))
    if inj: flags.append(f"{inj['status']}: {inj['comment']}")
    elif x.name in sat and INJURY is None: flags.append('Sat out the last game')
    lg = hist[(hist.pid == x.pid) & hist.played].sort_values('date').tail(12)
    log = [dict(d=r.date[5:], o=('vs ' if r.home else '@ ') + r.opp, m=int(getattr(r, 'min')), pts=int(r.pts), reb=int(r.reb), ast=int(r.ast),
                fg3m=int(r.fg3m), pra=int(r.pra)) for r in lg.iloc[::-1].itertuples()]
    season_rows = hist[(hist.pid == x.pid) & hist.played & (hist.season == D.SEASON)]
    p = dict(id=int(x.pid), name=x.name, team=x.team, opp=x.opp, game=gl[x.game_id]['game'], pos=x.pg, mpg=round(x.m_ewm, 1),
             start=bool(x.start_prev) if x.start_prev == x.start_prev else False, flags=flags, log=log,
             avg={k: round(float(season_rows[k].mean()), 1) if len(season_rows) else None for k in PR.STATS}, gp=int(len(season_rows)),
             props={}, boost=getattr(x, 'boost', None) if isinstance(getattr(x, 'boost', None), str) else None)
    aim, aia = AI.lookup(AIR, gl[x.game_id]['game'], x.name, ['minutes'])
    if aia: p['ai'] = AI.note_of(aia); p['ai_min'] = round(x.m_ewm * aim, 1)
    for k in PR.STATS:
        proj = getattr(x, f'{k}_proj')
        if not proj == proj or proj <= 0: continue
        lo, md, hi = SP.quantiles(k, proj)
        e = dict(proj=round(proj, 1), lo=round(lo, 1), hi=round(hi, 1), opp=round(getattr(x, f'{k}_of'), 3))
        if len(PRW):
            q = PRW[(PRW.k == x.k) & (PRW.stat == k)]
            dkq = q[q.bkey == BKEY]
            if len(dkq):
                ln = dkq.point.mode().iloc[0]
                dd = dkq[dkq.point == ln]; so = dd[dd.side == 'Over']; su = dd[dd.side == 'Under']
                if len(so) and len(su):
                    po_m = 0.5 + 0.85 * (float(SP.p_over(k, proj, ln)[0]) - 0.5)
                    nv = imp(so.price.iloc[0]) / (imp(so.price.iloc[0]) + imp(su.price.iloc[0]))
                    e.update(line=float(ln), books=q[q.point == ln].pivot_table(index='book', columns='side', values='price', aggfunc='first').reset_index().rename(columns=str.lower).to_dict('records'))
                    for side, pr_, pm, pb in [('Over', int(so.price.iloc[0]), po_m, nv), ('Under', int(su.price.iloc[0]), 1 - po_m, 1 - nv)]:
                        L = mk_leg(f'{x.pid}-{k}-{side}', p['game'], PR.LABEL[k], f'{x.name} {side} {ln:g} {PR.LABEL[k].lower()}',
                                   f'{x.team} vs {x.opp} · proj {proj:.1f}', pr_, pm, pb, MODEL_W_PROP, flags=flags,
                                   extra=dict(pid=int(x.pid), stat=k, team=x.team, gid=int(x.game_id), market=k, side=side, line=float(ln),
                                              bid=bet_id((so if side == 'Over' else su).link.iloc[0], (so if side == 'Over' else su).sid.iloc[0]))
                                   | ai_p(k, proj, ln, aim, aia, pb, side))
                        e[side.lower()] = dict(id=L['id'], price=pr_, p=L['p'], pm=L['pm'], pb=L['pb'], edge=L['edge'], ev=L['ev'], **({'ai': L['ai_p']} if 'ai_p' in L else {}))
        for a in (ALT[(ALT.k == x.k) & (ALT.stat == k)].drop_duplicates('point').itertuples() if len(ALT) else []):   # books can list a rung twice
            n = int(a.point + 0.5)
            pm_ = 0.5 + 0.85 * (float(SP.p_over(k, proj, a.point)[0]) - 0.5)
            L = mk_leg(f'{x.pid}-{k}-alt{n}', p['game'], 'Alt ' + PR.LABEL[k].lower(), f'{x.name} {n}+ {PR.LABEL[k].lower()}',
                       f'{x.team} vs {x.opp} · proj {proj:.1f}', int(a.price), pm_, min(0.995, imp(a.price) / ALT_MARGIN), MODEL_W_PROP, flags=flags,
                       extra=dict(pid=int(x.pid), stat=k, team=x.team, gid=int(x.game_id), market=k, side='Over', line=float(a.point), alt=True,
                                  bid=bet_id(a.link, a.sid)) | ai_p(k, proj, a.point, aim, aia, min(0.995, imp(a.price) / ALT_MARGIN)))
            if not 0.5 <= L['p'] <= 0.97: legs.remove(L)   # keep the rungs worth a parlay leg
        p['props'][k] = e
    players.append(p)

# ---------- betslip ids and every book's price per leg (Thomas, 2026-11-23: each user's favorite book in My settings; the page
# re-prices a leg at that book where it has the same bet). The board's own book keeps the board's price. No extra credits. ----------
NAME = {x['id']: x['name'] for x in players}
nk = lambda n: key(pd.Series([n])).iloc[0]
OFF = {}
for r in (GR[GR.bkey.isin(BK.ALL) | GR.bkey.isin(BK.SHOP)].itertuples() if len(GR) else []):
    mk_ = {'h2h': 'moneyline', 'spreads': 'spread', 'totals': 'total'}.get(r.market)
    OFF[(r.bkey, 'g', f'{r.away} @ {r.home}', mk_, r.side, None if r.market == 'h2h' or r.point != r.point else float(r.point))] = (int(r.price), BK.bet_id(r.bkey, r.link, r.sid))
for r in (PRW[PRW.bkey.isin(BK.ALL) | PRW.bkey.isin(BK.SHOP)].itertuples() if len(PRW) else []):
    OFF[(r.bkey, 'p', r.k, r.stat, r.side, float(r.point))] = (int(r.price), BK.bet_id(r.bkey, r.link, r.sid))
for _b in list(BK.ALL) + list(BK.SHOP):
    for r in O.alt_rows(AEV, _b).itertuples():
        OFF[(_b, 'a', nk(r.player), r.stat, float(r.point))] = (int(r.price), BK.bet_id(_b, r.link, r.sid))
IDK = 'fx' if BOOK == 'Fanatics' else 'sid'
for L in legs:
    L['book'] = BOOK; L[IDK] = L.pop('bid', None)
    if L.get('alt'): k_ = ('a', nk(NAME.get(L['pid'], '')), L['market'], float(L['line']))
    elif L.get('pid') is not None: k_ = ('p', nk(NAME.get(L['pid'], '')), L['market'], L['side'], float(L['line']))
    else: k_ = ('g', L['game'], L['market'], L['side'], L.get('line'))
    off, ids = {}, {}
    for _b, _t in BK.ALL.items():
        v = OFF.get((_b,) + k_)
        if v: off[_t] = v[0]; ids[_t] = v[1]
    off[BOOK] = L['price']; ids[BOOK] = L.get(IDK)
    L['offers'] = off; L['ids'] = {b: i for b, i in ids.items() if i}
    shop = {**off, **{_t: OFF[(_b,) + k_][0] for _b, _t in BK.SHOP.items() if (_b,) + k_ in OFF}}
    L['shop'] = BK.better(L, shop)   # a book paying more at the same number (price check only)

# picks: with the book's own chances nothing has an edge, so no leg counts as Value (the model's edges lost live: props edge 5+
# hit 36%, model-edge spreads 5-13). Most likely to hit is the board's mode: parlays.nba_likely() (alt rungs 60%+ at -400 or
# longer, moneylines and main-line Overs 55%+ at -200 or longer, no threes Overs or main-line Unders, nothing flagged).
for L in legs:
    L['cat'] = ''
    L['likely'] = PZ.nba_likely(L)
pool = []
slips = PZ.build(sorted([L for L in legs if L['likely']], key=lambda L: (-L['p'], -L['edge'])), 3, metric=lambda L: L['p'])
slips = [[L['id'] for L in sl] for sl in slips]
sug = slips[0] if slips else []

# pick log: every priced leg of a game not yet started, as offered when this board was built (stamp = build time, so the free
# pre-tip rebuild logs too). scripts/nba_grade.py grades the last log before the day's first tip-off (nbamodel/odds.py graded_logs).
_now = pd.Timestamp.now(tz='UTC')
_open = {g['game'] for g in games if pd.Timestamp(g['start']) > _now}
LOGL = [l for l in legs if l['game'] in _open]
if LOGL and not args.no_log:
    stamp = _now.strftime('%Y-%m-%dT%H%MZ')
    os.makedirs(os.path.join(O.DIR, 'picks'), exist_ok=True)
    lf = os.path.join(O.DIR, 'picks', f'{day}_{stamp}.csv')
    if not os.path.exists(lf):
        pl = pd.DataFrame([{k: l.get(k) for k in ['id', 'gid', 'game', 'kind', 'market', 'side', 'line', 'pid', 'team', 'label', 'price', 'p', 'pm', 'pb', 'edge', 'ev', 'cat', 'book', 'ai_p']}
                           | {'alt': bool(l.get('alt')), 'flagged': bool(l['flags']), 'suggested': l['id'] in sug, 'likely': l['likely']} for l in LOGL])
        pl.to_csv(lf, index=False)
    # suggested parlays as the page builds them (every leg count), graded by scripts/nba_grade.py
    PZ.log(O.DIR, day, stamp, LOGL, [], nba=True, sim=PZ.Sim('nba', legs, {x['id']: x['pos'] for x in players}))
# backtest summary for the page
bt = {}
bf = os.path.join(D.DIR, 'backtest_games.csv')
if os.path.exists(bf):
    b = pd.read_csv(bf)
    rows = []
    for th in [0, 2, 4, 6]:
        a = b[b.edge.abs() >= th].ats_win.dropna(); t = b[b.tedge.abs() >= th].tot_win.dropna()
        rows.append(dict(edge=th, ats_n=int(len(a)), ats=round(float(a.mean()), 3), tot_n=int(len(t)), tot=round(float(t.mean()), 3)))
    bt = dict(games=int(len(b)), seasons='2023-24 to 2025-26', rows=rows,
              mae_model=round(float((b.res - b.margin).abs().mean()), 2), mae_line=round(float((b.res + b.spread).abs().mean()), 2))
pb = os.path.join(D.DIR, 'backtest_props.json')
if os.path.exists(pb):
    bt['props'] = json.load(open(pb))

if LOGL and not args.no_log:   # today's legs were just logged: grade again so the page lists them as waiting (Refresh results)
    import subprocess
    subprocess.run([sys.executable, os.path.join(os.path.dirname(os.path.abspath(__file__)), 'nba_grade.py')], check=False, stdout=subprocess.DEVNULL)
gr = os.path.join(O.DIR, 'grade_report.json')
LIVE = json.load(open(gr)) if os.path.exists(gr) else None
# Parlays tab (daywin.py, Thomas 2026-12-22): slips for each tip-off window, logged and graded
import daywin as DW
if os.environ.get('GITHUB_WORKFLOW') == 'Test site':   # test copy only: rebuild past nights' slips from the live boards saved in git
    import subprocess
    subprocess.run([sys.executable, os.path.join(os.path.dirname(os.path.abspath(__file__)), 'day_backfill.py'), 'nba'], check=False)
_SUG = DW.page_data('nba', legs, games, players, str(day), log_it=not args.no_log)
_WIN = DW.safe_report('nba')
DATA = dict(live=LIVE, injuries=INJURY is not None, day=day, dayLabel=pd.Timestamp(day).strftime(tf('%A, %B %-d')), taken=taken.strftime(tf('%A %-I:%M %p ET')) if taken is not None else None,
            propsTaken=os.path.basename(pfile)[17:-5] if pfile else None, altTaken=os.path.basename(afile)[15:-5] if afile else None, through=G.date.max(), book=BOOK,
            games=games, players=players, legs=legs, suggested=sug, slips=slips, pool=[l['id'] for l in pool], backtest=bt,
            teams=[dict(team=t.team, off=round(t.off, 1), deff=round(t.deff, 1), net=round(t.net, 1)) for t in teams.itertuples()],
            aiNotes=AI.game_notes(AIR), aiRecord=AI.record('nba'), aiOn=bool(AIR.get('games')), sug=_SUG, sugAt=pd.Timestamp.now(tz='UTC').isoformat(), winrec=_WIN)   # AI read, shadow mode
B = os.path.join(ROOT, 'board')
head = open(os.path.join(B, 'head.html')).read().replace('<title>Player Props Board</title>', '<title>NBA Props Board</title>')
import bank as BANK
nav = BANK.nav('nba')
SPORT_CSS = """<style>
.sportnav { display: flex; flex-wrap: wrap; gap: 6px; max-width: 1080px; margin: 0 auto; padding: 14px max(16px, env(safe-area-inset-left, 0px)) 0; }
.sportnav a { font: 700 15px var(--display, sans-serif); letter-spacing: .08em; text-transform: uppercase; text-decoration: none; color: var(--muted); border: 1px solid var(--line); border-radius: 999px; padding: 6px 16px; background: var(--panel); }
.sportnav a[aria-current="page"] { background: var(--ink); color: var(--bg); border-color: var(--ink); }
.sportnav a.bell { margin-left: auto; padding: 6px 12px; }
</style>"""
def clean(o):
    if isinstance(o, dict): return {k: clean(v) for k, v in o.items()}
    if isinstance(o, (list, tuple)): return [clean(v) for v in o]
    if isinstance(o, (np.integer,)): return int(o)
    if isinstance(o, (float, np.floating)): return None if o != o else float(o)
    if isinstance(o, np.bool_): return bool(o)
    return o
data = json.dumps(clean(DATA), separators=(',', ':')).replace('</', '<\\/')
html = ('<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n'
        '<meta name="robots" content="noindex, nofollow">\n' + BANK.APP_HEAD + head + SPORT_CSS + '\n<style>\n' + open(os.path.join(B, 'nba.css')).read() + '</style>\n</head>\n<body>\n' + nav
        + open(os.path.join(B, 'nba_body.html')).read()
        + f'<script type="application/json" id="nba-data">{data}</script>\n<script>\n' + open(os.path.join(B, 'nba_app.js')).read() + '</script>\n</body>\n</html>\n')
os.makedirs(os.path.join(B, 'site'), exist_ok=True)
open(os.path.join(B, 'site', 'nba.html'), 'w').write(html)
print(f'NBA board for {day}: {len(games)} games, {len(players)} players, {len(legs)} priced legs, {len(sug)} suggested -> board/site/nba.html')

# Bank Builder page (bank.py): heavy-favorite slips from all three boards, rebuilt whenever a board builds
BANK.safe_build(log_it=not args.no_log)
