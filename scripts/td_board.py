"""Build the Touchdown Board page (board/touchdown-board.html) from this week's TD picks and props odds.

Run after scripts/td_picks.py. Publish the output as the Touchdown Board artifact.
"""
import sys, os, glob, json, re; sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..'))
ROOT = os.path.join(os.path.dirname(__file__), '..')
import numpy as np, pandas as pd
from timefmt import tf
from nflmodel.model import G
from nflmodel.odds import TEAMS
from nflmodel import touchdowns as T

f = sorted(glob.glob(os.path.join(ROOT, 'odds_log', 'picks', '*_td.csv')))[-1]
season, wk = os.path.basename(f).split('_')[:2]; season, week = int(season), int(wk[2:])
A = pd.read_csv(f)
C = pd.read_csv(f.replace('_td.csv', '_td_picks.csv'))[['pid', 'category', 'why']]
A = A.merge(C, on='pid', how='left')
GW = G[(G.season == season) & (G.week == week)]
props = sorted(glob.glob(os.path.join(ROOT, 'odds_log', 'props', 'anytime_td_*.json')))[-1]
rows = []
for e in json.load(open(props)):
    for bk in e.get('bookmakers', []):
        for m in bk['markets']:
            for o in m['outcomes']:
                if o.get('name', 'Yes') == 'Yes' and o.get('description'):
                    rows.append((TEAMS.get(e['home_team']), TEAMS.get(e['away_team']), o['description'], bk['title'], o['price']))
O = pd.DataFrame(rows, columns=['home', 'away', 'player', 'book', 'price']); O['k'] = T._key(O.player)
POSN = {'RB': 'running backs', 'WR': 'receivers', 'TE': 'tight ends', 'QB': 'quarterbacks'}
num = lambda x, f=lambda v: v: None if x != x else f(x)
out = []
for r in A.itertuples():
    away, home = r.game.split(' @ ')
    g = GW[(GW.home_team == home) & (GW.away_team == away)].iloc[0]
    k = T._key(pd.Series([r.full_name])).iloc[0]
    bks = O[(O.home == home) & (O.away == away) & (O.k == k)].sort_values('price', ascending=False)
    why = r.why if isinstance(r.why, str) else None
    if why is None:
        bits = [f"{r.h_carries:.1f} carries and {r.h_targets:.1f} targets a game", f"{r.h_gl_share * 100:.0f}% of the team's goal-line chances",
                f"team expected to score {r.imp_pts:.1f}"]
        if abs(r.def_td) >= 0.15:
            bits.append(f"{r.defteam} allows {'more' if r.def_td > 0 else 'fewer'} TDs than average to {POSN[r.position]}")
        if r.dc_rank == r.dc_rank:
            dc = f"depth chart {r.position}{int(r.dc_rank)}"
            if r.dc_prev == r.dc_prev and int(r.dc_prev) != int(r.dc_rank): dc += f" (was {r.position}{int(r.dc_prev)} at his last game)"
            bits.append(dc)
        why = ', '.join(bits)
        if r.missed_n >= 1:
            why = f"Missed the last {int(r.missed_n)} game{'s' if r.missed_n > 1 else ''}, so his usage is from before that. " + why
    no_role = r.h_carries + r.h_targets < 0.05
    if no_role:
        why = (f"No carries or targets yet this season{f' (depth chart {r.position}{int(r.dc_rank)})' if r.dc_rank == r.dc_rank else ''}, "
               f"so this is the model's baseline for a player without a role; team expected to score {r.imp_pts:.1f}.")
    out.append(dict(id=r.pid, name=r.full_name, team=r.posteam, opp=r.defteam, home=home, away=away, game=r.game,
                    day=str(g.gameday.date()), time=str(g.gametime), weekday=str(g.weekday), pos=r.position,
                    model=round(r.model_prob * 100, 1), book=num(r.book_prob, lambda v: round(v * 100, 1)),
                    best=num(r.best_price, int), bestBook=r.best_book if isinstance(r.best_book, str) else None,
                    median=num(r.median_price, round), ev=num(r.ev, lambda v: round(v * 100, 1)),
                    cat=r.category if isinstance(r.category, str) else '',
                    carries=round(r.h_carries, 1), targets=round(r.h_targets, 1), gl=round(r.h_gl_share * 100), rz=round(r.h_rz_share * 100),
                    tdpg=round(r.h_tds, 2), room=round(r.room_share * 100), last=round(r.last_share * 100), missed=0 if no_role else int(r.missed_n),
                    imp=round(r.imp_pts, 1), deftd=round(r.def_td, 2), why=why,
                    depth=num(r.dc_rank, int), depthPrev=num(r.dc_prev, int),
                    books=[dict(b=b.book, p=int(b.price)) for b in bks.itertuples()]))
taken = pd.Timestamp(os.path.basename(props)[11:26].replace('T', ' ')[:-1] if False else os.path.basename(props)[11:].split('.')[0].replace('Z', ''))
from nflmodel import weather as W
try:
    WXB = W.prop_weather(GW)
    weather = {f'{r.away_team} @ {r.home_team}': dict(desc=r.desc, note=r.note) for r in GW.merge(WXB[['game_id', 'desc', 'note']], on='game_id').itertuples()}
except Exception as e:
    print('weather unavailable:', e); weather = {}; WXB = None
D = dict(weather=weather, season=season, week=week, taken=taken.tz_localize('UTC').tz_convert('America/New_York').strftime(tf('%A, %B %-d at %-I:%M %p ET')), players=out)
# rushing / receiving / passing yards
MK = {'Rushing yards': 'rush', 'Receiving yards': 'rec', 'Passing yards': 'pass', 'Receptions': 'recs'}
YKEYS = {'player_rush_yds': 'rush', 'player_reception_yds': 'rec', 'player_pass_yds': 'pass', 'player_receptions': 'recs'}
yf = os.path.join(ROOT, 'odds_log', 'picks', f'{season}_wk{week:02d}_yards.csv')
yprops = sorted(glob.glob(os.path.join(ROOT, 'odds_log', 'props', 'yards_*.json')))
yards = []
if os.path.exists(yf) and yprops:
    Yd = pd.read_csv(yf)
    yrows = []
    rprops = sorted(glob.glob(os.path.join(ROOT, 'odds_log', 'props', 'recs_*.json')))
    for e in json.load(open(yprops[-1])) + (json.load(open(rprops[-1])) if rprops else []):
        for bk in e.get('bookmakers', []):
            for m in bk['markets']:
                for o in m['outcomes']:
                    if o.get('description') and o.get('point') is not None:
                        yrows.append((TEAMS.get(e['home_team']), TEAMS.get(e['away_team']), YKEYS.get(m['key'], 'rec'),
                                      o['description'], bk['title'], o['name'], o['point'], o['price']))
    YO = pd.DataFrame(yrows, columns=['home', 'away', 'kind', 'player', 'book', 'side', 'pt', 'pr']); YO['k'] = T._key(YO.player)
    gl = {r.game: r for r in GW.assign(game=GW.away_team + ' @ ' + GW.home_team).itertuples()}
    for (pid, market), grp in Yd.groupby(['pid', 'market']):
        kind = MK[market]
        r = grp.iloc[0]; away, home = r.game.split(' @ '); g = gl[r.game]
        sides = {x.side: dict(line=float(x.best_line), price=int(x.best_price), book=x.best_book, p=round(float(x.model_prob), 4),
                              model=round(float(x.model_only), 4), mkt=round(float(x.market_prob), 4), ev=round(float(x.ev), 4),
                              **({'ai': round(float(x.ai_prob), 4)} if 'ai_prob' in grp and x.ai_prob == x.ai_prob else {})) for x in grp.itertuples()}
        lean = grp.sort_values('ev', ascending=False).iloc[0]
        cat = grp.category.dropna(); cat = cat.iloc[0] if len(cat) else ''
        note = grp.note.dropna(); note = note.iloc[0] if len(note) else ''
        k = T._key(pd.Series([r.player])).iloc[0]
        bl = YO[(YO.home == home) & (YO.away == away) & (YO.kind == kind) & (YO.k == k)]
        books = []
        for b, bg in bl.groupby('book'):
            o = bg[bg.side == 'Over']; u = bg[bg.side == 'Under']
            books.append(dict(b=b, o=dict(pt=float(o.pt.iloc[0]), pr=int(o.pr.iloc[0])) if len(o) else None,
                              u=dict(pt=float(u.pt.iloc[0]), pr=int(u.pr.iloc[0])) if len(u) else None))
        yards.append(dict(id=f'{pid}-{kind}', pid=pid, name=r.player, team=r.team, opp=r.opp, game=r.game, home=home, away=away,
                          day=str(g.gameday.date()), time=str(g.gametime), weekday=str(g.weekday), pos=r.position, market=kind,
                          line=float(r.line), lean=lean.side, sides=sides, projection=float(r.projection), median=float(r['median']),
                          q25=float(r.q25), q75=float(r.q75), recent=float(r.recent_yds), carries=float(r.carries), targets=float(r.targets),
                          imp=float(r.imp_pts), margin=float(r.exp_margin), defyds=float(r.def_yds) if r.def_yds == r.def_yds else 0.0,
                          missed=int(r.missed_n), depth=num(r.dc_rank, int), depthPrev=num(r.dc_prev, int), regular=bool(r.regular),
                          gap=float(r.gap), ev=float(lean.ev), p=float(lean.model_prob), cat=cat, note=note,
                          ai=r.ai_note if 'ai_note' in grp and isinstance(r.ai_note, str) and r.ai_note else None,
                          books=sorted(books, key=lambda x: x['b'])))
    yt = pd.Timestamp(os.path.basename(yprops[-1])[6:].split('.')[0].replace('Z', ''))
    D['yards'] = yards
    D['yardsTaken'] = yt.tz_localize('UTC').tz_convert('America/New_York').strftime(tf('%A, %B %-d at %-I:%M %p ET'))

# alternate-line milestones (scripts/yards_picks.py), one entry per player and market
mf = os.path.join(ROOT, 'odds_log', 'picks', f'{season}_wk{week:02d}_milestones.csv')
aprops = sorted(glob.glob(os.path.join(ROOT, 'odds_log', 'props', 'altyards_*.json')))
if os.path.exists(mf):
    M = pd.read_csv(mf); ms = []
    gl = {r.game: r for r in GW.assign(game=GW.away_team + ' @ ' + GW.home_team).itertuples()}
    for (pid, market), grp in M.groupby(['pid', 'market'], sort=False):
        r = grp.iloc[0]; kind = MK[market]; g = gl.get(r.game)
        if g is None: continue
        steps = [dict(m=int(x.milestone), p=round(float(x.prob), 4), model=round(float(x.model_only), 4), book=round(float(x.book_prob), 4),
                      price=int(x.best_price), bk=x.best_book, n=int(x.books), ev=round(float(x.ev), 4),
                      cat=x.category if isinstance(x.category, str) else '',
                      **({'ai': round(float(x.ai_prob), 4)} if 'ai_prob' in grp and x.ai_prob == x.ai_prob else {})) for x in grp.sort_values('milestone').itertuples()]
        cats = set(s['cat'] for s in steps)
        cat = 'Value' if 'Value' in cats else 'Likely hit' if 'Likely hit' in cats else ''
        ms.append(dict(id=f'{pid}-{kind}-m', pid=pid, name=r.player, team=r.team, opp=r.opp, game=r.game, day=str(g.gameday.date()), time=str(g.gametime),
                       weekday=str(g.weekday), pos=r.position, market=kind, projection=float(r.projection), median=float(r['median']),
                       line=None if r.main_line != r.main_line else float(r.main_line), regular=bool(r.regular), risky=bool(r.risky),
                       cat=cat, steps=steps))
    D['milestones'] = ms
    if aprops:
        at = pd.Timestamp(os.path.basename(aprops[-1])[9:].split('.')[0].replace('Z', ''))
        D['altTaken'] = at.tz_localize('UTC').tz_convert('America/New_York').strftime(tf('%A, %B %-d at %-I:%M %p ET'))

# every priced leg for the parlay builder, at the books Thomas uses: Fanatics first, DraftKings as the fallback when Fanatics
# doesn't offer that bet (2026-11-23; DraftKings only from 2026-11-11). A leg is a market + side + number; it lists its price at
# each of those books that offers that exact number. See books.py.
from nflmodel.stats import norm
import books as BK
BOOKS = {'draftkings': 'DraftKings', 'fanduel': 'FanDuel', 'fanatics': 'Fanatics', 'DraftKings': 'DraftKings', 'FanDuel': 'FanDuel', 'Fanatics': 'Fanatics'}
def _dec(a): return 1 + a / 100 if a > 0 else 1 + 100 / -a
def _imp(a): return -a / (-a + 100.0) if a < 0 else 100.0 / (a + 100.0)
def _cat(x): return x if isinstance(x, str) else ''
def _inv(q):   # standard normal quantile by bisection
    lo, hi = -8.0, 8.0
    for _ in range(60):
        mid = (lo + hi) / 2
        if norm.cdf(mid) < q: lo = mid
        else: hi = mid
    return (lo + hi) / 2
LEGS = {}
# FanDuel (Thomas, 2026-11-23, for My settings' favorite book): its price is added to legs Fanatics or DraftKings also offer, so a
# user who picks FanDuel sees FanDuel's numbers in the builder. It is already in every NFL pull (all US books), so it costs no
# credits. It never changes a leg's chance (no FanDuel book chance in the blend), the headline book, or the logged suggestions.
EXTRA_BOOKS = ['FanDuel']
PARLAY_BOOKS = BK.ORDER + EXTRA_BOOKS
BOOK_KEY = dict(BK.KEY, FanDuel='fanduel')
# betslip ids so a slip can open in the book's betslip with its legs loaded (no extra credits):
# DraftKings outcome ids ("sid", includeSids): https://sportsbook.draftkings.com/?outcomes=<sid>+<sid>
# Fanatics legs ("fx" = eventId:marketId:selectionId, from includeLinks' share-bet link; see books.py)
SID, FX, FD = {}, {}, {}   # FD: FanDuel 'marketId:selectionId' from its addToBetslip links (books.fd)
_PK = {'player_rush_yds': 'rush', 'player_reception_yds': 'rec', 'player_pass_yds': 'pass', 'player_receptions': 'recs'}
_AK = {'player_rush_yds_alternate': 'rush', 'player_reception_yds_alternate': 'rec', 'player_receptions_alternate': 'recs', 'player_pass_yds_alternate': 'pass'}
_pt = lambda v: None if v is None or v != v else round(float(v), 1)
for pre in ['anytime_td', 'yards', 'recs', 'altyards', 'altrecs', 'altpass']:
    fs = sorted(glob.glob(os.path.join(ROOT, 'odds_log', 'props', f'{pre}_*.json')))
    if not fs: continue
    for e in json.load(open(fs[-1])):
        h, a = TEAMS.get(e['home_team']), TEAMS.get(e['away_team'])
        for bk in e.get('bookmakers', []):
            if bk.get('key') not in ('draftkings', 'fanatics', 'fanduel'): continue
            fan, fdl = bk['key'] == 'fanatics', bk['key'] == 'fanduel'
            for m in bk['markets']:
                for o in m['outcomes']:
                    v = BK.fx(o.get('link')) if fan else BK.fd(o.get('link')) if fdl else o.get('sid')
                    if not v or not o.get('description'): continue
                    IDS = FX if fan else FD if fdl else SID
                    k = T._key(pd.Series([o['description']])).iloc[0]
                    if m['key'] == 'player_anytime_td' and o.get('name', 'Yes') == 'Yes': IDS[('td', h, a, k)] = v
                    elif m['key'] in _PK: IDS[('y', h, a, _PK[m['key']], k, o['name'], _pt(o.get('point')))] = v
                    elif m['key'] in _AK and o.get('name') == 'Over': IDS[('m', h, a, _AK[m['key']], k, _pt(o.get('point')))] = v


def add_leg(lid, book, price, sk=None, **kw):
    if book not in PARLAY_BOOKS: return
    l = LEGS.setdefault(lid, dict(id=lid, offers={}, bps=[], **kw))
    if book in l['offers']: return
    l['offers'][book] = int(price)
    if book == 'DraftKings' and sk is not None and SID.get(sk): l['sid'] = SID[sk]
    if book == 'Fanatics' and sk is not None and FX.get(sk): l['fx'] = FX[sk]
    if book == 'FanDuel' and sk is not None and FD.get(sk): l['fd'] = FD[sk]
    if book in EXTRA_BOOKS: return   # price only
    if kw.get('bp') == kw.get('bp') and kw.get('bp') is not None: l['bps'].append(kw['bp'])

# game lines: rebuild the model's margin and total from the picks file, then price every Fanatics/DraftKings number
gp = pd.read_csv(os.path.join(ROOT, 'odds_log', 'picks', f'{season}_wk{week:02d}.csv'))
snapf = sorted(glob.glob(os.path.join(ROOT, 'odds_log', 'snapshots', '*.csv')))[-1]
SN = pd.read_csv(snapf); SN = SN[SN.book.isin([BOOK_KEY[b] for b in PARLAY_BOOKS])]
_gk = lambda x: ('g', x.home_team, x.away_team, x.market, x.side, None if x.market == 'moneyline' else _pt(x.point))
if 'sid' in SN:
    for x in SN[(SN.book == 'draftkings') & SN.sid.notna()].itertuples(): SID[_gk(x)] = x.sid
if 'link' in SN:   # snapshots from 2026-11-23 on keep Fanatics' betslip links
    for x in SN[(SN.book == 'fanatics') & SN.link.notna()].itertuples():
        if BK.fx(x.link): FX[_gk(x)] = BK.fx(x.link)
    for x in SN[(SN.book == 'fanduel') & SN.link.notna()].itertuples():   # FanDuel links from the next pull on
        if BK.fd(x.link): FD[_gk(x)] = BK.fd(x.link)
sdm, sdt, GM = [], [], {}
for game, gg in gp.groupby('game'):
    away, home = game.split(' @ ')
    hs = gg[(gg.market == 'spread') & (gg.side == home)]; ov = gg[(gg.market == 'total') & (gg.side == 'Over')]
    info = dict(game_id=gg.game_id.iloc[0])
    if len(hs):
        h = hs.iloc[0]; pred = -h.model_line; S = -h.open_line; info['pm'] = pred
        if abs(S - pred) > 1: sdm.append((S - pred) / _inv(1 - h.model_prob))
    if len(ov):
        o = ov.iloc[0]; info['pt'] = o.model_line
        if abs(o.open_line - o.model_line) > 1: sdt.append((o.open_line - o.model_line) / _inv(1 - o.model_prob))
    GM[game] = info
SDM, SDT = float(np.median(sdm)), float(np.median(sdt))
print(f'game model spread sd {SDM:.1f}, total sd {SDT:.1f}')
for (home, away, book, market), bg in SN.groupby(['home_team', 'away_team', 'book', 'market']):
    game = f'{away} @ {home}'
    if game not in GM: continue
    gi = GM[game]; bk = BOOKS[book]
    for x in bg.itertuples():
        other = bg[(bg.side != x.side)]
        if market == 'moneyline':
            row = gp[(gp.game == game) & (gp.market == 'moneyline') & (gp.side == x.side)]
            if row.empty: continue
            model = float(row.model_prob.iloc[0]); lab = f'{x.side} moneyline'; lid = f'g-{gi["game_id"]}-ml-{x.side}'
            grp, gt, sl = f'g-{gi["game_id"]}-ml', f'{game} moneyline', x.side
        elif market == 'spread':
            if 'pm' not in gi or x.point != x.point: continue
            model = 1 - norm.cdf(-x.point, gi['pm'], SDM) if x.side == home else norm.cdf(x.point, gi['pm'], SDM)
            other = other[other.point == -x.point]; lab = f'{x.side} {x.point:+g}'; lid = f'g-{gi["game_id"]}-sp-{x.side}-{x.point:g}'
            hp = x.point if x.side == home else -x.point
            grp, gt, sl = f'g-{gi["game_id"]}-sp-{hp:g}', f'{game} spread {abs(x.point):g}', f'{x.side} {x.point:+g}'
        else:
            if 'pt' not in gi or x.point != x.point: continue
            po = 1 - norm.cdf(x.point, gi['pt'], SDT); model = po if x.side == 'Over' else 1 - po
            other = other[other.point == x.point]; lab = f'{x.side} {x.point:g}'; lid = f'g-{gi["game_id"]}-tot-{x.side}-{x.point:g}'
            grp, gt, sl = f'g-{gi["game_id"]}-tot-{x.point:g}', f'{game} total {x.point:g}', x.side
        bp = _imp(x.price) / (_imp(x.price) + _imp(other.price.iloc[0])) if len(other) else np.nan
        cat = gp[(gp.game == game) & (gp.market == market) & (gp.side == x.side)].category
        add_leg(lid, bk, x.price, sk=('g', home, away, market, x.side, None if market == 'moneyline' else _pt(x.point)), game=game, kind='Game', who=game, label=lab, grp=grp, gt=gt, sl=sl, model=float(model), bp=bp,
                cat=_cat(cat.iloc[0]) if len(cat) else '', key=f'{game}-{market}', flag='')
# touchdowns: one number, so only the price differs by book
for r in A.itertuples():
    away, home = r.game.split(' @ ')
    k = T._key(pd.Series([r.full_name])).iloc[0]
    bks = O[(O.home == home) & (O.away == away) & (O.k == k) & O.book.isin(PARLAY_BOOKS)]
    flag = 'Check role' if r.category == 'Check role' else ('small role' if r.h_carries + r.h_targets < 3 else '')
    for b in bks.itertuples():
        add_leg(f't-{r.pid}', b.book, b.price, sk=('td', home, away, k), game=r.game, kind='TD', who=r.full_name, pid=r.pid, label='anytime TD', grp=f't-{r.pid}', gt=f'{r.full_name} anytime TD', sl='Yes', team=r.posteam, model=float(r.model_prob),
                bp=float(r.book_prob) if r.book_prob == r.book_prob else np.nan, cat=_cat(r.category), key=f'td-{r.pid}', flag=flag)
# yards over/unders: each book's own number, with the model's chance at that number (scripts/yards_picks.py)
yb = yf.replace('_yards.csv', '_yards_books.csv')
if os.path.exists(yb):
    Yd = pd.read_csv(yf)
    for r in pd.read_csv(yb).itertuples():
        base = Yd[(Yd.pid == r.pid) & (Yd.market.map(MK) == r.kind) & (Yd.side == r.side)]
        if base.empty: continue
        m = base.iloc[0]; kind = r.kind.title()   # Rush, Rec, Pass, Recs (receptions)
        unit = 'receptions' if r.kind == 'recs' else f'{kind.lower()} yds'
        flag = 'Check role' if m.category == 'Check role' else ('' if m.regular else 'small role')
        # projection more than double or under half the line (receptions: 3+ catches apart): the books almost always know
        # something the model can't see (role change, injury), so the leg is flagged and kept off suggestions (Thomas, 2026-11-14)
        far = abs(m.projection - r.point) >= 3 if r.kind == 'recs' else (r.point > 0 and not 0.5 <= m.projection / r.point <= 2)
        if far: flag = 'Check role'
        ya, yh = m.game.split(' @ ')
        add_leg(f'y-{r.pid}-{kind}-{r.side}-{r.point:g}', r.book, r.price, sk=('y', yh, ya, r.kind, T._key(pd.Series([m.player])).iloc[0], r.side, _pt(r.point)), game=m.game, kind=kind, who=m.player, team=m.team,
                label=f'{r.side} {r.point:g} {unit}', model=float(r.model_only),
                pid=r.pid, grp=f'y-{r.pid}-{kind}-{r.point:g}', gt=f'{m.player} {r.point:g} {unit}', sl=r.side,
                bp=float(r.book_p) if r.book_p == r.book_p else float(m.market_prob), cat=_cat(m.category) if m.best_line == r.point else '',
                key=f'{r.pid}-{kind}', flag=flag)
# milestones: one number, only the price differs by book
mb = mf.replace('_milestones.csv', '_milestones_books.csv')
# alt ladders from an older pull than the main props (weekly runs refresh only alt passing): the books have moved or
# pulled many of those rungs, so they're flagged (kept off suggestions and the betslip link) with the pull date
def _newest(prefix):
    fs = sorted(glob.glob(os.path.join(ROOT, 'odds_log', 'props', f'{prefix}_*.json')))
    return pd.Timestamp(re.search(r'_(\d{4}-\d\d-\d\dT\d{4})Z', fs[-1]).group(1)) if fs else None
_main = max([t for t in (_newest('yards'), _newest('recs')) if t is not None], default=None)
ALT_AGE = {}
for _k, _f in [('rush', 'altyards'), ('rec', 'altyards'), ('recs', 'altrecs'), ('pass', 'altpass')]:
    _t = _newest(_f)
    if _t is not None and _main is not None and _main - _t > pd.Timedelta(hours=12):
        ALT_AGE[_k] = _t.tz_localize('UTC').tz_convert('America/New_York').strftime(tf('%b %-d'))
if os.path.exists(mb):
    Ms = pd.read_csv(mf); Ms['kind'] = Ms.market.map(MK)
    Ms = Ms.set_index(['pid', 'kind', 'milestone'])
    for r in pd.read_csv(mb).itertuples():
        if (r.pid, r.kind, r.milestone) not in Ms.index: continue
        m = Ms.loc[(r.pid, r.kind, r.milestone)]
        if not 0.05 <= m.prob <= 0.97: continue
        kind = r.kind.title()   # Rush, Rec, Recs: the same key as the player's main line, so a slip holds one or the other
        unit = 'receptions' if r.kind == 'recs' else f'{kind.lower()} yds'
        flag = 'Check role' if m.risky else ('' if m.regular else 'small role')
        if r.kind in ALT_AGE: flag = f'old line (pulled {ALT_AGE[r.kind]})'
        ma, mh = m.game.split(' @ ')
        add_leg(f'm-{r.pid}-{kind}-{r.milestone}', r.book, r.price, sk=('m', mh, ma, r.kind, T._key(pd.Series([m.player])).iloc[0], _pt(r.milestone - 0.5)), game=m.game, kind='Milestone', who=m.player, team=m.team,
                label=f'{r.milestone}+ {unit}', model=float(m.model_only), alt=True, main=float(m.main_line) if m.main_line == m.main_line else None,
                pid=r.pid, grp=f'm-{r.pid}-{kind}', gt=f'{m.player} alt {unit}', sl=f'{r.milestone}+', bp=float(m.book_prob), cat=_cat(m.category),
                key=f'{r.pid}-{kind}', flag=flag)
# chance = model blended with the books' no-vig chance: 50/50 normally, leaning on the books for long shots
# (model weight 0.5 at a 25%+ book chance, sliding to 0.2 below about 12%), since the model is least reliable in the tails.
# Each leg's headline price is Fanatics' when Fanatics offers it, else DraftKings' (books.py); the page re-prices legs at the
# book picked in the Parlay builder.
legs = []
for l in LEGS.values():
    if not BK.pick(l['offers']): continue   # FanDuel-only bets stay off the board
    bps = l.pop('bps'); l.pop('bp', None)
    bk = float(np.mean(bps)) if bps else l['model']
    bk = min(0.99, max(0.005, bk))
    w = 0.5 * min(1.0, max(0.4, (bk - 0.03) / 0.22))
    pp = w * l['model'] + (1 - w) * bk
    book = BK.pick(l['offers'])
    d = _dec(l['offers'][book])
    l.update(model=round(l['model'], 4), book_p=round(bk, 4), p=round(pp, 4), price=l['offers'][book], book=book,
             ev=round(pp * d - 1, 4), edge=round(pp - 1 / d, 4))
    legs.append(l)
# Off-market lines (Thomas, 2026-12-09): a main yards/receptions number that sits off the OTHER books' middle number in the
# latest pull (8-9 books, no extra credits). The soft side (Over a low number, Under a high one) is tagged "offm" on the page
# and tracked in the Model record. Tested on 57 games (Nov 12 - Dec 8): soft sides at Fanatics/DraftKings/FanDuel hit 57.6%
# vs 55.4% break-even (+4% ROI, n=436) against -5.9% for all legs, but the 90% range still crosses 0, so suggestions don't
# use it yet. Scripts: /mnt/project-files/parlay-edges/offmarket_grade.py.
OFFM_GAP = {'Pass': 3.0, 'Rush': 1.5, 'Rec': 1.5, 'Recs': 1.0}
_OFFM_MK = {'player_pass_yds': 'Pass', 'player_rush_yds': 'Rush', 'player_reception_yds': 'Rec', 'player_receptions': 'Recs'}
def offm_lines():
    """{(game, player key, kind): {book title or key: Over number}} from the newest main yards + receptions pulls."""
    out = {}
    for pre in ('yards', 'recs'):
        fs = sorted(glob.glob(os.path.join(ROOT, 'odds_log', 'props', f'{pre}_*.json')))
        if not fs: continue
        for e in json.load(open(fs[-1])):
            h, a = TEAMS.get(e['home_team']), TEAMS.get(e['away_team'])
            for bk in e.get('bookmakers', []):
                for m in bk['markets']:
                    if m['key'] not in _OFFM_MK: continue
                    for o in m['outcomes']:
                        if o.get('name') != 'Over' or o.get('point') is None or not o.get('description'): continue
                        k = (f'{a} @ {h}', T._key(pd.Series([o['description']])).iloc[0], _OFFM_MK[m['key']])
                        out.setdefault(k, {})[BOOKS.get(bk['key'], bk['key'])] = float(o['point'])
    return out
def offm_tag(l, lines):
    """{'mid': other books' middle number, 'by': how far off, 'n': books, 'books': [his books on the soft side]} or None."""
    if l['kind'] not in OFFM_GAP or l.get('alt') or not str(l['id']).startswith('y-') or l.get('sl') not in ('Over', 'Under'): return None
    pt = float(l['id'].rsplit('-', 1)[1])
    bl = lines.get((l['game'], T._key(pd.Series([l.get('who') or ''])).iloc[0], l['kind']))
    if not bl or len(bl) < 4: return None
    soft, mids = [], []
    for b in l['offers']:
        if bl.get(b) != pt: continue   # the book's main number must be this leg's number
        mid = float(np.median([v for k, v in bl.items() if k != b]))
        off = pt - mid
        if (l['sl'] == 'Over' and off <= -OFFM_GAP[l['kind']]) or (l['sl'] == 'Under' and off >= OFFM_GAP[l['kind']]):
            soft.append(b); mids.append(mid)
    if not soft: return None
    mid = float(np.median(mids))
    return dict(mid=mid, by=round(abs(pt - mid), 1), n=len(bl), books=soft)
_OFFL = offm_lines()
for l in legs:
    t = offm_tag(l, _OFFL)
    if t: l['offm'] = t
print(sum(1 for l in legs if l.get('offm')), 'off-market legs (soft side of a number off the other books)')
D['legs'] = legs
# AI read (airead.py, shadow mode): game notes, and the shadow record (plain chance vs AI chance on the props it changed)
try:
    import airead as _AI
    _air = _AI.load('nfl', f'{season}_wk{week:02d}')
    D['aiNotes'] = _AI.game_notes(_air); D['aiRecord'] = _AI.record('nfl'); D['aiOn'] = bool(_air.get('games'))
except Exception as _e:
    print('AI read notes skipped:', _e)
# for the "line changed?" editor (board/site/lines.js): the game model's spread and total sd, and the yards
# model's outcome spreads (written by scripts/yards_picks.py), so the page can re-price a line DraftKings moved
D['gsd'] = dict(m=round(SDM, 2), t=round(SDT, 2))
_ydf = os.path.join(ROOT, 'odds_log', 'picks', 'yard_dists.json')
if os.path.exists(_ydf): D['ydist'] = json.load(open(_ydf))
# every player's projection for the week (scripts/yards_picks.py), so Refresh odds can add a prop posted after this run (Thomas, 2026-12-02)
_pjf = os.path.join(ROOT, 'odds_log', 'picks', f'{season}_wk{week:02d}_proj.json')
D['proj'] = json.load(open(_pjf)) if os.path.exists(_pjf) else []
# kickoff (UTC) per game: the page drops legs from games that have started (DraftKings pulls pregame lines at kickoff)
_wk = G[(G.season == season) & (G.week == week)]
D['starts'] = {f'{g.away_team} @ {g.home_team}': pd.Timestamp(f'{g.gameday.date()} {g.gametime if isinstance(g.gametime, str) else "00:00"}').tz_localize('America/New_York').tz_convert('UTC').strftime('%Y-%m-%dT%H:%M:%SZ')
               for g in _wk.itertuples()}
print(sum(1 for l in legs if l.get('fx')), 'of', sum(1 for l in legs if 'Fanatics' in l['offers']), 'Fanatics legs have a Fanatics betslip id;',
      sum(1 for l in legs if l.get('sid')), 'of', sum(1 for l in legs if 'DraftKings' in l['offers']), 'DraftKings legs have a DraftKings one')
# season game logs for every player on the board (play-by-play derived; weeks his team played without him show as DNP)
H = T.history(); H = H[H.season == season]
pids = {l['pid'] for l in legs if l.get('pid')} | {p['id'] for p in out} | {y['pid'] for y in D.get('yards', [])} | {x['pid'] for x in D['proj']}
GS = G[(G.season == season) & (G.game_type == 'REG') & G.result.notna()]
logs = {}
for pid, hg in H[H.pid.isin(pids)].groupby('pid'):
    hg = hg.sort_values('week'); team = hg.posteam.iloc[-1]; byw = {r.week: r for r in hg.itertuples()}
    teamg = GS[(GS.home_team == team) | (GS.away_team == team)]
    weeks = sorted(set(teamg.week) | set(byw))
    rows = []
    for w in weeks:
        r = byw.get(w)
        if r is not None:
            home, away = r.game_id.split('_')[3], r.game_id.split('_')[2]
            opp = away if r.posteam == home else home; at = r.posteam != home
            rows.append([int(w), opp, at, int(r.carries), round(r.rush_yds), int(r.targets), int(r.receptions), round(r.rec_yds), int(r.tds)])
        else:
            g = teamg[teamg.week == w].iloc[0]; at = g.away_team == team
            rows.append([int(w), g.home_team if at else g.away_team, bool(at), None, None, None, None, None, None])
    logs[pid] = dict(name=hg.full_name.iloc[-1], pos=hg.position.iloc[-1], team=team, g=rows)
# QBs: the play-by-play log above has only rushing/receiving, so QB logs are rebuilt from nflverse weekly stats with
# passing columns (L['p'] per row: completions, attempts, gross passing yds, pass TDs, INTs; the same yards passing
# props grade on). Thomas, 2026-11-19: a QB passing prop's log showed rushing and graded the line as receiving yds.
from nflmodel import passing as PS_
_pass_pids = {l['pid'] for l in legs if l.get('pid') and (l['kind'] == 'Pass' or 'pass yds' in l['label'])} \
    | {y['pid'] for y in D.get('yards', []) if y.get('market') == 'pass'} | {m['pid'] for m in D.get('milestones', []) if m.get('market') == 'pass'} | {x['pid'] for x in D['proj'] if x['kind'] == 'pass'}
try:
    _src = os.path.join(PS_.CACHE, f'stats_player_week_{season}.csv')
    QS = pd.read_csv(_src if os.path.exists(_src) else PS_.URL.format(y=season), low_memory=False,
                     usecols=lambda c: c in ['player_id', 'player_display_name', 'position', 'season_type', 'week', 'game_id', 'team', 'completions',
                                             'attempts', 'passing_yards', 'passing_tds', 'passing_interceptions', 'carries', 'rushing_yards',
                                             'rushing_tds', 'targets', 'receptions', 'receiving_yards', 'receiving_tds'])
    QS = QS[(QS.season_type == 'REG') & (QS.position == 'QB')].fillna(0)
except Exception as e:   # stats file unreachable: keep the play-by-play logs
    print('QB passing logs skipped:', e); QS = pd.DataFrame(columns=['player_id'])
_qb_pids = _pass_pids | {pid for pid, L in logs.items() if L['pos'] == 'QB'}
for pid, qg in QS[QS.player_id.isin(_qb_pids)].groupby('player_id'):
    qg = qg.sort_values('week'); team = qg.team.iloc[-1]; byw = {r.week: r for r in qg.itertuples()}
    teamg = GS[(GS.home_team == team) | (GS.away_team == team)]
    rows, prow = [], []
    for w in sorted(set(teamg.week) | set(byw)):
        r = byw.get(w)
        if r is not None and (r.attempts > 0 or r.carries > 0):
            home, away = r.game_id.split('_')[3], r.game_id.split('_')[2]
            opp = away if r.team == home else home
            rows.append([int(w), opp, r.team != home, int(r.carries), round(r.rushing_yards), int(r.targets), int(r.receptions),
                         round(r.receiving_yards), int(r.rushing_tds + r.receiving_tds)])
            prow.append([int(r.completions), int(r.attempts), round(r.passing_yards), int(r.passing_tds), int(r.passing_interceptions)])
        else:
            g = teamg[teamg.week == w]
            if g.empty: continue
            g = g.iloc[0]; at = g.away_team == team
            rows.append([int(w), g.home_team if at else g.away_team, bool(at), None, None, None, None, None, None]); prow.append(None)
    logs[pid] = dict(name=qg.player_display_name.iloc[-1], pos='QB', team=team, g=rows, p=prow)
# team changes: compare what the old and new offenses give his position (volume per game, recency-weighted),
# and his own production before and after. Display only: as a model input it did not improve 2024-25 backtests.
HA = T.history().sort_values(['pid', 'gameday'])
CTX = T.team_context(HA).set_index(['game_id', 'posteam', 'position'])
CNOW = T.team_context_now(HA)
MAIN = {'WR': ['targets', 'rec_yds'], 'TE': ['targets', 'rec_yds'], 'RB': ['carries', 'targets', 'rush_yds', 'rec_yds'], 'QB': ['carries', 'rush_yds']}
for pid, L in logs.items():
    x = HA[HA.pid == pid].tail(25); team = L['team']
    if (x.posteam == team).all() or x.posteam.iloc[-1] != team: continue
    old = x[x.posteam != team]; old_team = old.posteam.iloc[-1]; old = old[old.posteam == old_team].tail(17)
    new = x[(x.posteam == team) & (x.gameday > old.gameday.max())]
    if new.empty: continue
    pos = x.position.iloc[-1]; first = new.iloc[0]
    if pos == 'QB': continue
    try:
        co = CTX.loc[(old.game_id.iloc[-1], old_team, pos)]; cn = CNOW.loc[(team, pos)]
    except KeyError:
        continue
    stats_ = MAIN.get(pos, ['targets'])
    ctx = {c: [round(float(co[f'at_{c}']), 1), round(float(cn[f'at_{c}']), 1)] for c in ['targets', 'carries', 'rec_yds', 'rush_yds']}
    his = {c: [round(float(old[c].mean()), 1), round(float(new[c].mean()), 1)] for c in ['targets', 'carries', 'rec_yds', 'rush_yds']}
    k = stats_[0] if pos != 'RB' else None
    vo = sum(ctx[c][0] for c in (['carries', 'targets'] if pos == 'RB' else [stats_[0]])); vn = sum(ctx[c][1] for c in (['carries', 'targets'] if pos == 'RB' else [stats_[0]]))
    chg = (vn - vo) / vo if vo else 0.0
    L['move'] = dict(frm=old_team, to=team, season=int(first.season), week=int(first.week), pos=pos, ctx=ctx, his=his,
                     n_old=len(old), n_new=len(new), chg=round(chg, 3),
                     verdict='benefits' if chg >= 0.10 else 'falls' if chg <= -0.10 else 'similar')
D['logs'] = logs
print(sum('move' in v for v in logs.values()), 'players on new teams')
print(len(logs), 'game logs')

# season check: flag a likely-looking yards side that has lost most of the time this season (4+ games played).
# The recency weights reach back into earlier seasons and old teams, so a player in a new role can be
# projected off his old usage (e.g. a backup turned starter); his own season is the warning sign.
for l in legs:
    if l['kind'] not in ('Rush', 'Rec', 'Recs', 'Pass', 'Milestone') or l.get('pid') not in logs: continue
    LG_ = logs[l['pid']]; is_pass = 'pass' in l['label']
    if is_pass and 'p' not in LG_: continue
    num = float(re.search(r'[\d.]+', l['label']).group())
    line = num - 0.5 if l['kind'] == 'Milestone' else num
    over = l['kind'] == 'Milestone' or l['sl'] == 'Over'
    if is_pass:
        # QB passing (Thomas, 2026-11-29, Bo Nix): show "hit X/Y this season" like the other markets. Display only, no
        # season/trend flag: on graded 2026 props neither flag picked out legs that missed more than the board said.
        vals = [LG_['p'][j][2] for j, r in enumerate(LG_['g']) if r[3] is not None and LG_['p'][j] is not None]
        hits = sum((v > line) if over else (v < line) for v in vals)
        l['season'] = f'{hits}/{len(vals)}'
        continue
    rows = [r for r in LG_['g'] if r[3] is not None]
    i = 4 if 'rush' in l['label'] else 6 if 'receptions' in l['label'] else 7
    hits = sum((r[i] > line) if over else (r[i] < line) for r in rows)
    l['season'] = f'{hits}/{len(rows)}'
    if len(rows) >= 4 and l['p'] >= 0.55 and hits / len(rows) < 0.4 and not l['flag']:
        l['flag'] = 'season disagrees'
    # recent trend (Thomas, 2026-11-25: Corum had cleared 57.5 rushing yds in each of his last 3 games as the lead back,
    # yet his Under was a likely leg): a side his last 3 games all went against is flagged and kept off suggestions, so
    # an alt rung that follows the trend fills in instead
    last = rows[-3:]
    if len(last) == 3 and not l['flag'] and not any((r[i] > line) if over else (r[i] < line) for r in last):
        l['flag'] = 'trend disagrees'

# suggested parlay: at each book, the best-edge qualifying leg from each of the four strongest games; keep the book with the higher EV
LG = pd.DataFrame(legs)
ALL = LG.copy()
LG = LG[(LG.cat.isin(['Value', 'Optimal', 'Secure', 'TD value', 'Likely hit'])) & (LG.flag == '') & (LG.p >= 0.55)]
# an Over on a yards/receptions line under 60% ("not secure") is swapped for the same player's likeliest alternate line
# that is 60%+ and fairly priced (edge 0+); alt lines are overs only, so Unders stay (same rule as board/app.js)
ALTS = ALL[(ALL.alt == True) & (ALL.flag == '') & (ALL.p >= 0.6) & (ALL.edge >= 0)] if 'alt' in ALL else ALL.iloc[:0]
def _safer(r):
    if r.get('alt') == True or r.kind not in ('Rush', 'Rec', 'Recs', 'Pass') or r.sl != 'Over' or r.p >= 0.6: return r
    c = ALTS[(ALTS.key == r.key) & (ALTS.p > r.p)].sort_values('p', ascending=False)
    if c.empty: return r
    a = c.iloc[0].copy(); a['swapped'] = True; print(f'  safer alt: {r.who} {r.label} ({r.p:.0%}) -> {a.label} ({a.p:.0%})'); return a
if len(LG):
    LG = pd.DataFrame([_safer(r) for _, r in LG.iterrows()]).drop_duplicates('id')
    LG['swapped'] = LG.get('swapped', False).fillna(False).astype(bool) if 'swapped' in LG else False
sug = []
for b in BK.ORDER:
    X = LG[LG.offers.map(lambda o: b in o)].copy()
    X['d'] = X.offers.map(lambda o: _dec(o[b])); X['evb'] = X.p * X.d - 1; X['edgeb'] = X.p - 1 / X.d
    X = X[(X.evb > 0.03) | X.swapped].sort_values('edgeb', ascending=False).groupby('game').head(1).head(4)
    sug.append((len(X), b == BK.PRIMARY, b, list(X.id), X.p.prod(), X.d.prod()))
    print(f'suggested at {b}: EV {X.p.prod() * X.d.prod() - 1:+.1%}, hit {sug[-1][4]:.1%}, decimal {sug[-1][5]:.2f}:', list(X.label + ' ' + X.who.where(X.kind != 'Game', '')))
best = max(sug)   # Fanatics (Thomas's book) unless DraftKings can fill more legs
D['suggested'] = dict(book=best[2], ids=best[3])

# save this week's picks and suggested parlays (same rules as the Parlay builder), then grade every finished week for the
# Model record tab (nflmodel/record.py: free nflverse scores and stats, DraftKings prices)
import parlays as PZ
from nflmodel import record as REC
_gone = REC.started(season, week)   # only games not yet kicked off count as picks (no hindsight in the record)
_pre = [l for l in legs if l['game'] not in _gone]
REC.log_legs(season, week, _pre)
REC.log_offm(season, week, _pre)   # off-market legs, first price seen before kickoff
_pos = {k: v.get('pos') for k, v in logs.items()}   # positions for the game simulation's leg links (as the page's posOf)
PZ.log(os.path.join(ROOT, 'odds_log'), f'{season}_wk{week:02d}', taken.strftime('%Y-%m-%dT%H%MZ'), _pre, nfl=True, pos=_pos)
for _tag, _gs in REC.early_slates(season, week).items():   # Tue-Sat games' own parlays (wed, thu, fri, sat), counted on their day
    _sl = [l for l in _pre if l['game'] in _gs]
    if _sl: PZ.log(os.path.join(ROOT, 'odds_log'), f'{season}_wk{week:02d}{_tag}', taken.strftime('%Y-%m-%dT%H%MZ'), _sl, nfl=True, pos=_pos)
D['record'] = REC.record()
print('model record:', len(D['record']['picks']), 'pick groups,', len(D['record']['parlays']['groups']), 'parlay groups; graded weeks', D['record']['graded'])

# (the old one-off week 9 blind test tab was removed 2026-11-29: Model record grades real picks at real lines)

# The Odds API event id per game (from the latest game-line snapshot, 0 credits): the board's "Live odds" button asks the
# live-odds Worker (worker/odds-refresh.js) for one game by this id
_ev = pd.read_csv(snapf)
if 'event_id' in _ev:
    D['events'] = {f'{x.away_team} @ {x.home_team}': x.event_id for x in _ev.drop_duplicates(['home_team', 'away_team']).itertuples()
                   if f'{x.away_team} @ {x.home_team}' in D['starts']}
# last week's unplayed games (Monday night when the opener run builds the new week) stay on the board until kickoff
from nflmodel import carryover as CO
_cg = CO.carry(D, pd.Timestamp.now(tz='UTC'))
if _cg: print('kept from last week until kickoff:', ', '.join(_cg))

# Weather tab (2026-12-06): each game's stadium forecast, the prop adjustments it brings, and how weather has moved
# totals and props before (odds_log/weather_history.json, scripts/weather_history.py). The page also asks Open-Meteo
# (free, no key) for the latest forecast when it opens, so the tab stays current between board runs.
try:
    import math
    _f = lambda v, nd=1: None if v is None or (isinstance(v, float) and math.isnan(v)) else round(float(v), nd)
    _wb = WXB.set_index('game_id') if WXB is not None else pd.DataFrame()
    _applied = {}
    if os.path.exists(yf):   # the multipliers the props were actually priced with (wx_mult in the picks file)
        _yd = pd.read_csv(yf)
        if 'wx_mult' in _yd:
            for (gm, mk), x in _yd.groupby(['game', 'market']):
                m = float(x.wx_mult.median())
                if abs(m - 1) >= 0.005: _applied.setdefault(gm, {})[MK[mk]] = round(m, 3)
    _wg = []
    for r in GW.sort_values(['gameday', 'gametime']).itertuples():
        gm = f'{r.away_team} @ {r.home_team}'
        if gm not in D.get('starts', {gm: 1}) and gm not in weather: continue
        w = _wb.loc[r.game_id] if r.game_id in _wb.index else None
        ll = W.STADIUMS.get(r.stadium_id)
        roof = (w.roof if w is not None else r.roof)
        _wg.append(dict(game=gm, game_id=r.game_id, day=str(r.gameday.date()), time=str(r.gametime), weekday=str(r.weekday),
                        stadium=r.stadium if isinstance(r.stadium, str) else '', roof=roof if isinstance(roof, str) else '',
                        surface=r.surface if isinstance(r.surface, str) else '', lat=ll[0] if ll else None, lon=ll[1] if ll else None,
                        indoor=bool(isinstance(roof, str) and roof in W.INDOOR),
                        wind=_f(w.wind) if w is not None else None, rain=_f(w.rain, 2) if w is not None else None,
                        temp=_f(w.temp) if w is not None else None, gust=_f(w.get('gust')) if w is not None else None,
                        pop=_f(w.get('pop'), 0) if w is not None else None, code=_f(w.get('code'), 0) if w is not None else None,
                        src=w.src if w is not None and isinstance(w.src, str) else '', desc=w.desc if w is not None else '',
                        mult={k: round(float(w[f'm_{k}']), 3) for k in W.STAT_NAMES} if w is not None else {},
                        applied=_applied.get(gm, {})))
    _hist = os.path.join(ROOT, 'odds_log', 'weather_history.json')
    D['wx'] = dict(games=_wg, taken=pd.Timestamp.now(tz='America/New_York').strftime(tf('%A, %B %-d at %-I:%M %p ET')),
                   history=json.load(open(_hist)) if os.path.exists(_hist) else None, overWind=12)
except Exception as e:
    print('weather tab unavailable:', e)

B = os.path.join(ROOT, 'board')
data = json.dumps(D, separators=(',', ':')).replace('</', '<\\/')
html = (open(os.path.join(B, 'head.html')).read() + open(os.path.join(B, 'body.html')).read().replace('2026 · Week 10', f'{season} · Week {week}')
        + f'<script type="application/json" id="td-data">{data}</script>\n<script>\n' + open(os.path.join(B, 'app.js')).read() + '</script>\n')
open(os.path.join(B, 'touchdown-board.html'), 'w').write(html)
# sport switch shown on the hosted site (each sport is its own page: index.html = NFL, nba.html = NBA)
SPORT_CSS = """<style>
.sportnav { display: flex; flex-wrap: wrap; gap: 6px; max-width: 1080px; margin: 0 auto; padding: 14px max(16px, env(safe-area-inset-left, 0px)) 0; }
.sportnav a { font: 700 15px var(--display, sans-serif); letter-spacing: .08em; text-transform: uppercase; text-decoration: none; color: var(--muted); border: 1px solid var(--line); border-radius: 999px; padding: 6px 16px; background: var(--panel); }
.sportnav a[aria-current="page"] { background: var(--ink); color: var(--bg); border-color: var(--ink); }
.sportnav a.bell { margin-left: auto; padding: 6px 12px; }
.sportnav a.gear { margin-left: auto; padding: 6px 12px; }
.sportnav a.gear + a.bell { margin-left: 0; }
</style>"""
def sport_nav(cur):   # NFL, NBA, NHL and Bank Builder (bank.py)
    import bank as BANK
    return BANK.nav(cur)
# standalone copy for a static host (render.yaml publishes board/site): a full document, kept out of search engines
import bank as BANK
head = open(os.path.join(B, 'head.html')).read()
body = html[len(head):]
head = head.replace('<title>Player Props Board</title>', '<title>NFL Props Board</title>')
os.makedirs(os.path.join(B, 'site'), exist_ok=True)
open(os.path.join(B, 'site', 'index.html'), 'w').write(
    '<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n'
    '<meta name="robots" content="noindex, nofollow">\n' + BANK.APP_HEAD + head + SPORT_CSS + '\n</head>\n<body>\n' + sport_nav('nfl') + body + '</body>\n</html>\n')
print('wrote board/touchdown-board.html', len(out), 'TD players,', len(yards), 'yards props,', len(D.get('milestones', [])), 'milestone ladders,', len(legs), 'parlay legs')

# nba.html is built by scripts/nba_board.py (NBA was off the board Nov 18-24, 2026)

# Bank Builder page (bank.py): heavy-favorite slips from all three boards, rebuilt whenever a board builds
import bank as BANK
BANK.safe_build()
