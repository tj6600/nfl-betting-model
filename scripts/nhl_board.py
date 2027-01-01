"""Build the NHL board (board/site/nhl.html): game picks, shots on goal, goalie saves, parlay builder.

  python scripts/nhl_board.py [--update] [--date YYYY-MM-DD] [--no-log]

--update refreshes the current season from the GitHub mirror first (python -m nhlmodel.data).
Game lines and probable goalies come from ESPN's scoreboard (DraftKings prices, free). Shots-on-goal and saves lines
come from the latest odds_log/nhl/props_<day>_*.json (python -m nhlmodel.odds props: about 2 Odds API credits per game).
Without that file the props tabs show projections only.
"""
import sys, os, json, glob, argparse, datetime as dt
sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..'))
import numpy as np, pandas as pd
from timefmt import tf
from nhlmodel import data as D, espn as E, odds as O, live as LV
from nhlmodel.features import skater_features, goalie_features
from nhlmodel.props import SogModel, SavesModel, norm_name
from nhlmodel.games import GameModel
from nhlmodel.stats import p_over, nb_cdf

ROOT = os.path.join(os.path.dirname(__file__), '..')
ET = 'America/New_York'
# weights on the model vs DraftKings no-vig, from the 2025-26 and 2026-27 backtests (output/nhl_*_backtest*.json)
W = {'Moneyline': 0.5,   # blend had the best log loss; model alone ~ DK
     'Puck line': 0.25,  # DK clearly better than the model
     'Total': 0.25,      # DK better than the model at the close
     'Shots on goal': 0.5,  # blend beat DK in both seasons
     'Saves': 0.5,       # blend slightly better than DK, small sample
     'Alt shots': 0.5, 'Alt saves': 0.5}   # alternate lines ("3+ shots"), same models as the main lines
ALT_MARGIN = 1.06   # alt lines have no Under to remove the vig; book chances are divided by an estimated 6% margin (as for NFL)

ap = argparse.ArgumentParser(); ap.add_argument('--update', action='store_true'); ap.add_argument('--date')
ap.add_argument('--no-log', action='store_true', help='rebuild the page only; save no pick or parlay log (the 9 AM grading run)')
args = ap.parse_args()
if args.update:
    D.fetch(D.CURRENT); D.build()
day = dt.date.fromisoformat(args.date) if args.date else pd.Timestamp.now(tz=ET).date()

games, sk, go, tg = D.load()
slate = E.scoreboard(day)
# a past --date rebuilds that slate (for testing grading); today keeps only games not yet started
if len(slate) and day >= pd.Timestamp.now(tz=ET).date():
    slate = slate[slate.status == 'STATUS_SCHEDULED'].reset_index(drop=True)
elif len(slate):   # past slate: the scoreboard drops odds after the game, so use the saved closing lines
    ef = os.path.join(ROOT, 'odds_log', 'nhl', 'espn_lines.csv')
    if os.path.exists(ef):
        cl = pd.read_csv(ef, dtype={'espn_id': str})
        cols = ['ml_home', 'ml_away', 'pl_home_pt', 'pl_home', 'pl_away', 'total', 'over', 'under']
        slate = slate.drop(columns=[c for c in cols if c in slate]).merge(cl[['espn_id'] + cols], on='espn_id', how='left')
# ---------- book (Thomas, 2026-11-23): Fanatics when it prices the slate, else DraftKings ----------
# ESPN's free game lines are DraftKings'. The daily props pull also saves The Odds API's game lines for Fanatics and DraftKings
# (python -m nhlmodel.odds props, 3 credits). The whole board uses one book so every parlay can be placed there: Fanatics when it
# has game lines for 80%+ of today's games and, once props are pulled, 80%+ as many shots/saves lines as DraftKings.
import books as BK
BOOK, FX = BK.FALLBACK, {}
_gf, _pf = O.latest('games'), O.latest('props', day)
_GR = O.game_rows(json.load(open(_gf))) if _gf and len(slate) and day >= pd.Timestamp.now(tz=ET).date() else pd.DataFrame()
if len(_GR):
    _GR = _GR[pd.to_datetime(_GR.start, utc=True).dt.tz_convert(ET).dt.date == day]
    _fan = _GR[_GR.book == 'fanatics']
    _have = set(zip(_fan[_fan.market == 'h2h'].home, _fan[_fan.market == 'h2h'].away))
    _ng = sum((r.home, r.away) in _have for r in slate.itertuples())
    _PR = O.prop_rows(json.load(open(_pf))) if _pf else pd.DataFrame(columns=['book'])
    _np = {b: int((_PR.book == b).sum()) for b in ('fanatics', 'draftkings')}
    if _ng >= 0.8 * len(slate) and (_np['draftkings'] == 0 or _np['fanatics'] >= 0.8 * _np['draftkings']):
        BOOK = BK.PRIMARY
        for i, r in slate.iterrows():   # Fanatics' own lines replace ESPN's DraftKings ones (missing ones stay empty, never DK)
            q = _fan[(_fan.home == r.home) & (_fan.away == r.away)]
            px = lambda mk, sd: q[(q.market == mk) & (q.side == sd)]
            mh, ma, sh, sa, ov, un = px('h2h', r.home), px('h2h', r.away), px('spreads', r.home), px('spreads', r.away), px('totals', 'Over'), px('totals', 'Under')
            slate.loc[i, ['ml_home', 'ml_away', 'pl_home_pt', 'pl_home', 'pl_away', 'total', 'over', 'under']] = [
                mh.price.iloc[0] if len(mh) else np.nan, ma.price.iloc[0] if len(ma) else np.nan,
                sh.point.iloc[0] if len(sh) and len(sa) else np.nan, sh.price.iloc[0] if len(sh) and len(sa) else np.nan, sa.price.iloc[0] if len(sh) and len(sa) else np.nan,
                ov.point.iloc[0] if len(ov) and len(un) else np.nan, ov.price.iloc[0] if len(ov) and len(un) else np.nan, un.price.iloc[0] if len(ov) and len(un) else np.nan]
    print(f'Fanatics game lines for {_ng} of {len(slate)} games, props Fanatics {_np["fanatics"]} vs DraftKings {_np["draftkings"]} -> board book {BOOK}')
BKEY = BK.KEY[BOOK]
INJ = LV.injuries()
games2, sk2, go2, tg2, GID, NOTES = LV.augment(games, sk, go, tg, slate, day, INJ)
seasons = sorted(games.season.unique())

# ---------- models (fit on every finished game) ----------
skf, lm = skater_features(sk2, tg2)
sm = SogModel().fit(skf, lm, skf.season.isin(seasons) & skf.sog.notna())
skf['mu'] = sm.mu(skf)
st, lm2 = goalie_features(go2, tg2)
vm = SavesModel().fit(st, lm2, st.season.isin(seasons))
st['mu'] = vm.mu(st)
gm = GameModel().fit(games2, go2, tg2, seasons)
d = gm.d
d['lam'] = gm.lam(d)


def dec(a): return 1 + a / 100 if a > 0 else 1 + 100 / -a
def imp(a): return 1 / dec(a)


legs = []
# Big-underdog shooters (Thomas, 2026-12-09): when a skater's team is under 42% to win, his shots Overs hit less than the board
# said in every slice tested (DK lines 2025-26 early/late, this season's board early/late): alt shots Overs 68.8% vs 72.5% said,
# main Unders above break-even. Our shots model has no game-script term, so the board's chance moves 0.15 on the log-odds scale
# (about 3-4 pts) against the Over, and the Overs carry a flag that keeps them out of every suggestion, slip and ladder.
DOG_Q, DOG_SHIFT, DOG_FLAG = 0.42, 0.15, 'Big underdog'
ML_P = {}   # (game id, team) -> the board's moneyline chance, filled after the games are built
# Main-line shots Unders (Thomas, 2027-01-01): the Unders that made the Parlays tab hit 56-59% where the board said 63-64%
# (Dec 2026), and board-wide Unders said 60-65% hit 58.7%. Their chance is lowered 5 pts (Parlays tab replay Dec 1-31:
# +2.3u -> +29.8u, slip legs 62.5% hit vs 60% said; 3 pts and 7 pts replayed worse, so re-check). Same cut in board/nhl_app.js.
UNDER_CUT = 0.05


def dog_adjust(p, kind, flags, extra):
    """Shots legs for a skater whose team is a big underdog: chance moved against the Over, Overs flagged."""
    if kind not in ('Shots on goal', 'Alt shots') or not extra: return p, flags
    q = ML_P.get((extra.get('gid'), extra.get('team')))
    if q is None or q >= DOG_Q: return p, flags
    over = extra.get('side', 'Over') == 'Over'
    z = np.log(p / (1 - p)) + (-DOG_SHIFT if over else DOG_SHIFT)
    p = float(1 / (1 + np.exp(-z)))
    if over: flags = list(flags) + [f"{DOG_FLAG} ({extra['team']} {q:.0%} to win): shots Overs hit less"]
    return p, flags


def mk_leg(lid, game, kind, label, sub, price, p_model, p_book, flags=(), extra=None):
    w = W[kind]
    p = p_model if p_book is None else w * p_model + (1 - w) * p_book
    p, flags = dog_adjust(p, kind, flags, extra)
    if kind == 'Shots on goal' and (extra or {}).get('side') == 'Under': p = max(0.01, p - UNDER_CUT)
    leg = dict(id=lid, game=game, kind=kind, label=label, sub=sub, price=int(price), p=round(float(p), 4),
               pm=round(float(p_model), 4), pb=None if p_book is None else round(float(p_book), 4),
               edge=round((p - imp(price)) * 100, 1), ev=round((p * dec(price) - 1) * 100, 1), flags=list(flags))
    if extra: leg.update(extra)
    legs.append(leg)
    return leg


def nv(a, b): return imp(a) / (imp(a) + imp(b))


# ---------- games ----------
G = []
for r in slate.itertuples():
    g = GID[r.espn_id]
    gm_ = f'{r.away} @ {r.home}'
    h = d[(d.game_id == g) & (d.is_home == 1)]; a = d[(d.game_id == g) & (d.is_home == 0)]
    if not len(h) or not len(a):
        continue
    lh, la = float(h.lam.iloc[0]), float(a.lam.iloc[0])
    pr = gm.probs(lh, la)
    tp = gm.total_pmf(lh, la)
    nh, na = NOTES.get((g, r.home), {}), NOTES.get((g, r.away), {})
    row = dict(id=g, game=gm_, home=r.home, away=r.away, tip=pd.Timestamp(r.start).tz_convert(ET).strftime(tf('%-I:%M %p')), start=pd.Timestamp(r.start).tz_convert('UTC').strftime('%Y-%m-%dT%H:%M:%SZ'),
               xg_home=round(lh, 2), xg_away=round(la, 2), total=round(sum(t * p for t, p in tp.items()), 2),
               p_home=round(pr['home_win'], 3), gk_home=nh.get('goalie'), gk_away=na.get('goalie'),
               gk_home_ok=nh.get('confirmed', False), gk_away_ok=na.get('confirmed', False),
               out_home=nh.get('outs', []), out_away=na.get('outs', []), legs=[],
               tpmf=[round(float(tp.get(k, 0.0)), 5) for k in range(int(max(tp)) + 1)])   # total-goals chances, for the page's line editor
    ex = lambda market, side, line: dict(gid=g, market=market, side=side, line=line)
    if r.ml_home == r.ml_home and r.ml_away == r.ml_away and r.ml_home and r.ml_away:
        b = nv(r.ml_home, r.ml_away)
        pm_blend = W['Moneyline'] * pr['home_win'] + (1 - W['Moneyline']) * b
        row['pick'] = r.home if pm_blend >= 0.5 else r.away
        row['pick_p'] = round(max(pm_blend, 1 - pm_blend), 3)
        for side, price, pm, pb in [(r.home, r.ml_home, pr['home_win'], b), (r.away, r.ml_away, 1 - pr['home_win'], 1 - b)]:
            row['legs'].append(mk_leg(f'{g}-ml-{side}', gm_, 'Moneyline', f'{side} to win', gm_, price, pm, pb, extra=ex('moneyline', side, None))['id'])
    if r.pl_home == r.pl_home and r.pl_away == r.pl_away and r.pl_home_pt in (1.5, -1.5):
        b = nv(r.pl_home, r.pl_away)
        ph = pr['home_-1.5'] if r.pl_home_pt < 0 else pr['home_+1.5']
        row['pl'] = float(r.pl_home_pt)
        for side, pt, price, pm, pb in [(r.home, r.pl_home_pt, r.pl_home, ph, b), (r.away, -r.pl_home_pt, r.pl_away, 1 - ph, 1 - b)]:
            row['legs'].append(mk_leg(f'{g}-pl-{side}', gm_, 'Puck line', f'{side} {pt:+g}', gm_, price, pm, pb, extra=ex('puckline', side, float(pt)))['id'])
    if r.total == r.total and r.over == r.over and r.under == r.under:
        b = nv(r.over, r.under)
        po = sum(p for t, p in tp.items() if t > r.total)
        row['line_total'] = float(r.total)
        for side, price, pm, pb in [('Over', r.over, po, b), ('Under', r.under, 1 - po, 1 - b)]:
            row['legs'].append(mk_leg(f'{g}-to-{side}', gm_, 'Total', f'{side} {r.total:g} goals', gm_, price, pm, pb, extra=ex('total', side, float(r.total)))['id'])
    G.append(row)
gl = {g['id']: g for g in G}
ML_P.update({(L['gid'], L['side']): L['p'] for L in legs if L['kind'] == 'Moneyline'})

# ---------- props ----------
pfile = O.latest('props', day)
PRW = O.prop_rows(json.load(open(pfile))) if pfile else pd.DataFrame(columns=['player', 'stat', 'side', 'point', 'price', 'book'])
if len(PRW):
    PRW = PRW[PRW.book == BKEY].copy(); PRW['k'] = PRW.player.map(norm_name)


# alternate lines (Over only) for the parlays: python -m nhlmodel.odds alt
afile = O.latest('alt', day)
ALT = O.alt_rows(json.load(open(afile)), BKEY) if afile else O.alt_rows([])
if len(ALT): ALT['k'] = ALT.player.map(norm_name)


def alt_legs(x, g, stat, mu, r, kind, unit, flags, ai=(1.0, None)):
    """One leg per alt rung at the board's book for this player (kept when the blended chance is 50-97%)."""
    if not len(ALT): return
    for a in ALT[(ALT.k == norm_name(x.full_name)) & (ALT.stat == stat)].itertuples():
        n = int(a.point + 0.5)
        pb_ = min(0.995, imp(a.price) / ALT_MARGIN)
        L = mk_leg(f'{x.player_id}-{stat}-alt{n}', g['game'], kind, f'{x.full_name} {n}+ {unit}', f'{x.team} vs {x.opp} · proj {mu:.1f}',
                   int(a.price), float(p_over(a.point, mu, r)[0]), pb_, flags,
                   dict(pid=int(x.player_id), team=x.team, gid=int(x.game_id), market=stat, side='Over', line=float(a.point), alt=True,
                        sid=a.sid if isinstance(a.sid, str) and BOOK == 'DraftKings' else None, fx=BK.fx(a.link) if BOOK == 'Fanatics' else None)
                   | ai_extra(ai[0], ai[1], a.point, mu, r, W[kind], pb_))
        if not 0.5 <= L['p'] <= 0.97: legs.remove(L)


def prop_line(name, stat):
    if not len(PRW): return None
    q = PRW[(PRW.k == norm_name(name)) & (PRW.stat == stat)]
    if not len(q): return None
    ln = q.point.mode().iloc[0]; q = q[q.point == ln]
    o, u = q[q.side == 'Over'], q[q.side == 'Under']
    return (float(ln), int(o.price.iloc[0]), int(u.price.iloc[0])) if len(o) and len(u) else None


def chances(mu, r, lines):
    return {f'{int(k)}+': round(float(1 - nb_cdf(k - 1, mu, r)[0]), 3) for k in lines}


hist_sk = skf[skf.sog.notna()]
players = []
up = skf[skf.game_id.isin(gl) & (skf.n_prior >= 5)]
# ---------- AI read (airead.py, SHADOW MODE 2026-12-02): Claude reads ESPN injury notes and team news with goalie confirmations and
# each skater's last 3 games, and suggests bounded shots / ice time / saves changes. Only an extra "AI chance"; off with no key. ----------
import airead as AI
AIR = {'games': {}}
try:
    from nhlmodel import ai_context as AIC
    if not args.no_log:   # the 9 AM grading rebuild never reads (its games are over)
        AIR = AI.ensure('nhl', str(day), AIC.games(G, up, st[st.game_id.isin(gl)], hist_sk, go2[go2.saves.notna() & (go2.starter == True)], NOTES))
    else:
        AIR = AI.load('nhl', str(day))
except Exception as _e:
    print('AI read skipped:', _e)


def ai_extra(aim, aia, line, mu, r, w, pb, side='Over'):
    """Shadow AI chance for one leg: the same blend with the projection scaled by the AI read."""
    if not aia: return {}
    po = float(p_over(line, mu * aim, r)[0]); pm = po if side == 'Over' else 1 - po
    return dict(ai_p=round(w * pm + (1 - w) * pb if pb is not None else pm, 4))
for x in up.itertuples():
    g = gl[x.game_id]
    flags = []
    if isinstance(x.inj, str): flags.append(f'Injury report: {x.inj}')
    if x.days_off == x.days_off and x.days_off > 10: flags.append(f'Returning: last played {int(x.days_off)} days ago')
    lg = hist_sk[hist_sk.player_id == x.player_id].tail(12)
    log = [dict(d=r.game_date[5:], o=('vs ' if r.is_home else '@ ') + r.opp, toi=round(r.toi, 1), sog=int(r.sog), g=int(r.goals), a=int(r.assists),
                blk=int(r.blocked_shots)) for r in lg.iloc[::-1].itertuples()]
    cur = hist_sk[(hist_sk.player_id == x.player_id) & (hist_sk.season == LV.SEASON_CODE)]
    mu = float(x.mu)
    aim, aia = AI.lookup(AIR, g['game'], x.full_name, ['shots', 'toi'])   # ice time scales shots
    cdf = np.array([float(nb_cdf(k, mu, sm.r)[0]) for k in range(15)])
    lo, hi = int(np.searchsorted(cdf, 0.1)), int(np.searchsorted(cdf, 0.9))
    e = dict(proj=round(mu, 2), lo=lo, hi=hi, ch=chances(mu, sm.r, [2, 3, 4]))
    pl = prop_line(x.full_name, 'sog')
    if pl:
        ln, po, pu = pl
        pm = float(p_over(ln, mu, sm.r)[0]); b = nv(po, pu)
        e['line'] = ln
        for side, price, pmm, pb in [('Over', po, pm, b), ('Under', pu, 1 - pm, 1 - b)]:
            L = mk_leg(f'{x.player_id}-sog-{side}', g['game'], 'Shots on goal', f'{x.full_name} {side} {ln:g} shots', f'{x.team} vs {x.opp} · proj {mu:.1f}',
                       price, pmm, pb, flags, dict(pid=int(x.player_id), team=x.team, gid=int(x.game_id), market='sog', side=side, line=ln)
                       | ai_extra(aim, aia, ln, mu, sm.r, W['Shots on goal'], pb, side))
            e[side.lower()] = dict(id=L['id'], price=price, p=L['p'], edge=L['edge'], ev=L['ev'], **({'ai': L['ai_p']} if 'ai_p' in L else {}))
    alt_legs(x, g, 'sog', mu, sm.r, 'Alt shots', 'shots', flags, (aim, aia))
    if aia: e['ai'] = AI.note_of(aia); e['ai_proj'] = round(mu * aim, 2)
    players.append(dict(id=int(x.player_id), name=x.full_name, team=x.team, opp=x.opp, game=g['game'], pos='D' if x.position == 'D' else 'F',
                        toi=round(float(x.s_toi), 1), pp=round(float(x.l_pp_cf), 2), flags=flags, log=log, gp=int(len(cur)),
                        avg=round(float(cur.sog.mean()), 2) if len(cur) else None, sog=e))

goalies = []
hist_g = go2[go2.saves.notna() & (go2.starter == True)]
for x in st[st.game_id.isin(gl)].itertuples():
    g = gl[x.game_id]
    conf = NOTES.get((x.game_id, x.team), {}).get('confirmed', False)
    flags = [] if conf else ['Starter not confirmed: projected from recent starts']
    mu = float(x.mu)
    aim, aia = AI.lookup(AIR, g['game'], x.full_name, ['saves'])
    lg = hist_g[hist_g.player_id == x.player_id].tail(10)
    log = [dict(d=r.game_date[5:], o=('vs ' if r.is_home else '@ ') + r.opp, sa=int(r.shots_against), sv=int(r.saves),
                pct=round(r.saves / r.shots_against, 3) if r.shots_against else None) for r in lg.iloc[::-1].itertuples()]
    e = dict(proj=round(mu, 1), lo=round(mu - 1.28 * np.sqrt(mu + mu * mu / vm.r), 1), hi=round(mu + 1.28 * np.sqrt(mu + mu * mu / vm.r), 1),
             sv=round(float(x.sv_hat), 3))
    pl = prop_line(x.full_name, 'saves')
    if pl:
        ln, po, pu = pl
        pm = float(p_over(ln, mu, vm.r)[0]); b = nv(po, pu)
        e['line'] = ln
        for side, price, pmm, pb in [('Over', po, pm, b), ('Under', pu, 1 - pm, 1 - b)]:
            L = mk_leg(f'{x.player_id}-sv-{side}', g['game'], 'Saves', f'{x.full_name} {side} {ln:g} saves', f'{x.team} vs {x.opp} · proj {mu:.1f}',
                       price, pmm, pb, flags, dict(pid=int(x.player_id), team=x.team, gid=int(x.game_id), market='saves', side=side, line=ln)
                       | ai_extra(aim, aia, ln, mu, vm.r, W['Saves'], pb, side))
            e[side.lower()] = dict(id=L['id'], price=price, p=L['p'], edge=L['edge'], ev=L['ev'], **({'ai': L['ai_p']} if 'ai_p' in L else {}))
    alt_legs(x, g, 'saves', mu, vm.r, 'Alt saves', 'saves', flags, (aim, aia))
    if aia: e['ai'] = AI.note_of(aia); e['ai_proj'] = round(mu * aim, 1)
    goalies.append(dict(id=int(x.player_id), name=x.full_name, team=x.team, opp=x.opp, game=g['game'], confirmed=conf, flags=flags, log=log, saves=e))

# ---------- betslip ids so a slip can open at the board's book: DraftKings outcome ids (includeSids) or Fanatics legs (includeLinks) ----------
SID = {}
_id = (lambda r: BK.fx(r.link)) if BOOK == 'Fanatics' else (lambda r: r.sid if isinstance(r.sid, str) else None)
gfile = O.latest('games')
if gfile:
    gr = O.game_rows(json.load(open(gfile)))
    if 'sid' in gr:
        mk = {'h2h': 'moneyline', 'spreads': 'puckline', 'totals': 'total'}
        for r in gr[gr.book == BKEY].itertuples():
            pt = None if r.market == 'h2h' or r.point != r.point else float(r.point)
            if _id(r): SID[('g', f'{r.away} @ {r.home}', mk.get(r.market), r.side, pt)] = _id(r)
if pfile:
    pr_ = O.prop_rows(json.load(open(pfile)))
    if 'sid' in pr_:
        for r in pr_[pr_.book == BKEY].itertuples():
            if _id(r): SID[('p', norm_name(r.player), r.stat, r.side, float(r.point))] = _id(r)
NAME = {**{x['id']: x['name'] for x in players}, **{x['id']: x['name'] for x in goalies}}
IDK = 'fx' if BOOK == 'Fanatics' else 'sid'
for L in legs:
    L['book'] = BOOK
    if L.get('alt'):
        continue    # alt legs carry their own betslip id
    if L.get('pid') is not None:
        L[IDK] = SID.get(('p', norm_name(NAME.get(L['pid'], '')), L['market'], L['side'], float(L['line'])))
    else:
        L[IDK] = SID.get(('g', L['game'], L['market'], L['side'], L.get('line')))
# every book's price and betslip id per leg (Thomas, 2026-11-23: each user's favorite book in My settings; the page re-prices
# a leg at that book where it has the same bet). The board's own book keeps the board's price. No extra credits.
OFF = {}
if gfile:
    _mk = {'h2h': 'moneyline', 'spreads': 'puckline', 'totals': 'total'}
    for r in gr[gr.book.isin(BK.ALL) | gr.book.isin(BK.SHOP)].itertuples():
        OFF[(r.book, 'g', f'{r.away} @ {r.home}', _mk.get(r.market), r.side, None if r.market == 'h2h' or r.point != r.point else float(r.point))] = (int(r.price), BK.bet_id(r.book, r.link, r.sid))
if pfile:
    for r in pr_[pr_.book.isin(BK.ALL) | pr_.book.isin(BK.SHOP)].itertuples():
        OFF[(r.book, 'p', norm_name(r.player), r.stat, r.side, float(r.point))] = (int(r.price), BK.bet_id(r.book, r.link, r.sid))
if afile:
    _aev = json.load(open(afile))
    for _b in list(BK.ALL) + list(BK.SHOP):
        for r in O.alt_rows(_aev, _b).itertuples():
            OFF[(_b, 'a', norm_name(r.player), r.stat, float(r.point))] = (int(r.price), BK.bet_id(_b, r.link, r.sid))
for L in legs:
    if L.get('alt'): k = ('a', norm_name(NAME.get(L['pid'], '')), L['market'], float(L['line']))
    elif L.get('pid') is not None: k = ('p', norm_name(NAME.get(L['pid'], '')), L['market'], L['side'], float(L['line']))
    else: k = ('g', L['game'], L['market'], L['side'], L.get('line'))
    off, ids = {}, {}
    for _b, _t in BK.ALL.items():
        v = OFF.get((_b,) + k)
        if v: off[_t] = v[0]; ids[_t] = v[1]
    off[BOOK] = L['price']; ids[BOOK] = L.get('fx') if BOOK == 'Fanatics' else L.get('sid')
    L['offers'] = off; L['ids'] = {b: i for b, i in ids.items() if i}
    shop = {**off, **{_t: OFF[(_b,) + k][0] for _b, _t in BK.SHOP.items() if (_b,) + k in OFF}}
    L['shop'] = BK.better(L, shop)   # a book paying more at the same number (price check only)

# ---------- picks and suggested pool ----------
import parlays as PZ


def is_value(L):
    """Value legs (Thomas, 2026-11-16): shots on goal need expected value 3%+ (the only market where the model matched DK live;
    EV 3%+ went 21-18, +4.8%); saves never count (the model was worse than DK); game lines keep edge 3+ and 55%+.
    Nothing heavier than -200, no flags, no alt rungs."""
    if L['flags'] or L.get('alt') or L['price'] < PZ.MAX_JUICE or L['kind'] == 'Saves': return False
    if L['kind'] == 'Shots on goal': return L['ev'] >= 3 and L['p'] >= 0.5
    return L['edge'] >= 3 and L['p'] >= 0.55


for L in legs:
    L['pick'] = bool(L.get('market') == 'moneyline' and gl[L['gid']].get('pick') == L['side'])
    L['cat'] = 'Value' if is_value(L) else ''
ok = lambda l: not l['flags']
pool = sorted([l for l in legs if l['cat'] == 'Value'], key=lambda l: -l['ev'])
pool += sorted([l for l in legs if l['cat'] != 'Value' and ok(l) and not l.get('alt') and l['kind'] not in ('Saves', 'Alt saves') and l['edge'] >= 1.5
                and l['p'] >= 0.52 and l['price'] >= PZ.MAX_JUICE], key=lambda l: -l['edge'])

# pick log for grading (scripts/nhl_grade.py): every priced leg plus each game's winner pick
stamp = pd.Timestamp.now(tz='UTC').strftime('%Y-%m-%dT%H%MZ')
if legs and not args.no_log:
    os.makedirs(os.path.join(O.DIR, 'picks'), exist_ok=True)
    lf = os.path.join(O.DIR, 'picks', f'{day}_{stamp}.csv')
    pd.DataFrame([{k: l.get(k) for k in ['id', 'gid', 'game', 'kind', 'market', 'side', 'line', 'pid', 'team', 'label', 'price', 'p', 'pm', 'pb', 'edge', 'ev', 'cat', 'ai_p']}
                  | {'alt': bool(l.get('alt')), 'flagged': bool(l['flags']), 'pick': l['pick']} for l in legs]).to_csv(lf, index=False)
    # suggested parlays as the page builds them (both modes, every leg count), graded by scripts/nhl_grade.py
    PZ.log(O.DIR, day, stamp, legs, [l['id'] for l in pool],
           lambda L: PZ.likely(L) or (L.get('pick') and L['p'] >= 0.55 and L['price'] >= PZ.MAX_JUICE and not L['flags']), no_sgp={'Saves', 'Alt saves'},
           sim=PZ.Sim('nhl', legs, {x['id']: x['pos'] for x in players}), extra=True)

# ---------- backtest summary for the Model record tab ----------
bt = {}
for k, f in [('props', 'nhl_props_backtest.json'), ('props_now', 'nhl_props_backtest_2026-27.json'), ('games', 'nhl_game_backtest.json')]:
    fp = os.path.join(ROOT, 'output', f)
    if os.path.exists(fp): bt[k] = json.load(open(fp))
small = {}
if 'props' in bt:
    small['sog'] = {s: dict(lines=bt[k]['sog']['lines'], ll=bt[k]['sog']['logloss'], b3=bt[k]['sog']['betting']['blend_50']['ev>=0.03'],
                            b0=bt[k]['sog']['betting']['blend_50']['ev>=0.00']) for s, k in [('2025-26', 'props'), ('2026-27', 'props_now')] if k in bt}
    small['saves'] = dict(lines=bt['props']['saves']['lines'], ll=bt['props']['saves']['logloss'], b3=bt['props']['saves']['betting']['blend_50']['ev>=0.03'])
if 'games' in bt:
    gb = bt['games']
    small['ml'] = dict(n=gb['moneyline']['n'], ll=gb['moneyline']['logloss'], b0=gb['moneyline']['blend_50']['ev>=0.00'])
    small['pl'] = dict(n=gb['puck_line']['n'], ll=gb['puck_line']['logloss'], b0=gb['puck_line']['model']['ev>=0.00'])
    small['totals'] = {k: dict(n=v['n'], ll=v['logloss']) for k, v in gb.get('totals_close', {}).items()}
    small['winners'] = gb.get('winner_accuracy', {})
if legs and not args.no_log:   # today's legs were just logged: grade again so the page lists them as waiting (Refresh results)
    import subprocess
    subprocess.run([sys.executable, os.path.join(os.path.dirname(os.path.abspath(__file__)), 'nhl_grade.py')], check=False, stdout=subprocess.DEVNULL)
gr = os.path.join(O.DIR, 'grade_report.json')
LIVE = json.load(open(gr)) if os.path.exists(gr) else None

# Odds API event ids per game, and the Odds API's team names, for the parlay builder's "Refresh odds" button (board/site/live.js,
# worker/odds-refresh.js; Thomas 2026-11-28). From the odds files this run already read; the free events list fills any gap (0 credits).
EVENTS, TEAM_NAMES = {}, {}
def _take_events(evs):
    for e in evs or []:
        h, a = O.NAMES.get(e.get('home_team')), O.NAMES.get(e.get('away_team'))
        try: on_day = pd.Timestamp(e['commence_time']).tz_convert(ET).date() == day
        except Exception: on_day = False
        if h and a and e.get('id') and on_day:
            EVENTS.setdefault(f'{a} @ {h}', e['id']); TEAM_NAMES.setdefault(h, e['home_team']); TEAM_NAMES.setdefault(a, e['away_team'])
for _f in [pfile, afile, gfile]:
    if _f:
        try: _take_events(json.load(open(_f)))
        except Exception: pass
if any(g['game'] not in EVENTS for g in G):
    try: _take_events(O.slate_events(day))
    except (Exception, SystemExit) as _e: print('free events list unavailable:', _e)

# Parlays tab (daywin.py, Thomas 2026-12-22): slips for each tip-off window, logged and graded
import daywin as DW
if os.environ.get('GITHUB_WORKFLOW') == 'Test site':   # test copy only: rebuild past nights' slips from the live boards saved in git
    import subprocess
    subprocess.run([sys.executable, os.path.join(os.path.dirname(os.path.abspath(__file__)), 'day_backfill.py'), 'nhl'], check=False)
_SUG = DW.page_data('nhl', legs, G, players, str(day), log_it=not args.no_log)
_WIN = DW.safe_report('nhl')
DATA = dict(day=str(day), dayLabel=pd.Timestamp(day).strftime(tf('%A, %B %-d')), book=BOOK, through=games.game_date.max(),
            propsTaken=os.path.basename(pfile)[len(f'props_{day}_'):-5] if pfile else None, injuries=INJ is not None,
            nb=dict(sog=round(float(sm.r), 4), saves=round(float(vm.r), 4)),   # negative binomial sizes, for the line editor (board/site/lines.js)
            games=G, players=players, goalies=goalies, legs=legs, pool=[l['id'] for l in pool], backtest=small, live=LIVE, weights=W,
            events={g['game']: EVENTS[g['game']] for g in G if g['game'] in EVENTS}, teamNames=TEAM_NAMES,
            aiNotes=AI.game_notes(AIR), aiRecord=AI.record('nhl'), aiOn=bool(AIR.get('games')), sug=_SUG, sugAt=pd.Timestamp.now(tz='UTC').isoformat(), winrec=_WIN)   # AI read, shadow mode


def clean(o):
    if isinstance(o, dict): return {str(k): clean(v) for k, v in o.items()}
    if isinstance(o, (list, tuple)): return [clean(v) for v in o]
    if isinstance(o, np.integer): return int(o)
    if isinstance(o, (float, np.floating)): return None if o != o else float(o)
    if isinstance(o, np.bool_): return bool(o)
    return o


B = os.path.join(ROOT, 'board')
head = open(os.path.join(B, 'head.html')).read().replace('<title>Player Props Board</title>', '<title>NHL Board</title>')
import bank as BANK
nav = BANK.nav('nhl')
SPORT_CSS = """<style>
.sportnav { display: flex; flex-wrap: wrap; gap: 6px; max-width: 1080px; margin: 0 auto; padding: 14px max(16px, env(safe-area-inset-left, 0px)) 0; }
.sportnav a { font: 700 15px var(--display, sans-serif); letter-spacing: .08em; text-transform: uppercase; text-decoration: none; color: var(--muted); border: 1px solid var(--line); border-radius: 999px; padding: 6px 16px; background: var(--panel); }
.sportnav a[aria-current="page"] { background: var(--ink); color: var(--bg); border-color: var(--ink); }
.sportnav a.bell { margin-left: auto; padding: 6px 12px; }
</style>"""
data = json.dumps(clean(DATA), separators=(',', ':')).replace('</', '<\\/')
html = ('<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n'
        '<meta name="robots" content="noindex, nofollow">\n' + BANK.APP_HEAD + head + SPORT_CSS + '\n<style>\n' + open(os.path.join(B, 'nhl.css')).read() + '</style>\n</head>\n<body>\n' + nav
        + open(os.path.join(B, 'nhl_body.html')).read()
        + f'<script type="application/json" id="nhl-data">{data}</script>\n<script>\n' + open(os.path.join(B, 'nhl_app.js')).read() + '</script>\n</body>\n</html>\n')
os.makedirs(os.path.join(B, 'site'), exist_ok=True)
open(os.path.join(B, 'site', 'nhl.html'), 'w').write(html)
print(f'NHL board for {day}: {len(G)} games, {len(players)} skaters, {len(goalies)} goalies, {len(legs)} priced legs -> board/site/nhl.html')

# Bank Builder page (bank.py): heavy-favorite slips from all three boards, rebuilt whenever a board builds
BANK.safe_build(log_it=not args.no_log)
