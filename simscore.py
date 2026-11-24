"""Predicted final scores, as the Simulation tabs show them (board/site/sim.js score()), for the Model record (Thomas, 2026-11-24).

The page plays each game 20,000 times from its betting lines. This is the same simulation in Python, with the same seeded
draws and the constants read from sim.js itself, so the record grades the score the page predicted from the lines saved
before the game:
  NBA  the graded picks log of each day (the last board before the first tip): spread, total and moneyline, book no-vig
  NHL  the graded picks log of each day: moneyline and total
  NFL  the last odds snapshot before kickoff (odds_log/snapshots; Fanatics from Nov 24, DraftKings before)
Each graded game: {d: day, g: 'AWY @ HOM', ph, pa: predicted home / away score, p: the predicted winner's chance,
ah, aa: final score, k: [day, week, month menu keys]}. The page (board/head.html renderSimRecord) totals them.
No odds credits.
"""
import glob, json, math, os, re
import numpy as np
import pandas as pd

ROOT = os.path.dirname(os.path.abspath(__file__))
N = 20000
M32 = 0xFFFFFFFF


def _score_consts():
    s = open(os.path.join(ROOT, 'board', 'site', 'sim.js')).read()
    return json.loads(re.search(r'const SCORE = (\{.*?\});\n', s).group(1))


SCORE = _score_consts()


def ndtri(p):   # sim.js ndtri (Acklam, no Newton step)
    p = min(1 - 1e-12, max(1e-12, p))
    a = [-39.69683028665376, 220.9460984245205, -275.9285104469687, 138.357751867269, -30.66479806614716, 2.506628277459239]
    b = [-54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972, -13.28068155288572]
    c = [-0.007784894002430293, -0.3223964580411365, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783]
    d = [0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416]
    q = p if p < 0.5 else 1 - p
    if q < 0.02425:
        t = math.sqrt(-2 * math.log(q))
        x = (((((c[0] * t + c[1]) * t + c[2]) * t + c[3]) * t + c[4]) * t + c[5]) / ((((d[0] * t + d[1]) * t + d[2]) * t + d[3]) * t + 1)
    else:
        u = q - 0.5; r = u * u
        x = (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * u / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1)
    return x if p < 0.5 else -x


def _erf(x):
    s = np.sign(x); x = np.abs(x); t = 1 / (1 + 0.3275911 * x)
    return s * (1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * np.exp(-x * x))


def Phi(x): return 0.5 * (1 + _erf(np.asarray(x, float) / math.sqrt(2)))


_Z = {}


def draws(k):
    """sim.js draws(k): the same seeded normals (32-bit mixer + Box-Muller)."""
    if k in _Z: return _Z[k]
    s = (7 + k * 7919) & M32
    n = N * k; u = np.empty(n + (n & 1))
    for i in range(len(u)):
        s = (s + 0x6D2B79F5) & M32
        t = ((s ^ (s >> 15)) * (1 | s)) & M32
        t = ((t + (((t ^ (t >> 7)) * (61 | t)) & M32)) & M32) ^ t
        u[i] = ((t ^ (t >> 14)) & M32) / 4294967296
    r = np.sqrt(-2 * np.log(u[0::2] + 1e-300)); th = 2 * math.pi * u[1::2]
    z = np.empty(len(u)); z[0::2] = r * np.cos(th); z[1::2] = r * np.sin(th)
    _Z[k] = z[:n]
    return _Z[k]


def jround(x): return math.floor(x + 0.5)   # JavaScript Math.round


def centre(S, L):
    cl = lambda p: min(0.97, max(0.03, p))
    m = (sum(-x['line'] + S['sdM'] * ndtri(cl(x['p'])) for x in L['sp']) / len(L['sp']) if L['sp']
         else S['sdM'] * ndtri(cl(L['ml'])) if L['ml'] is not None else 0)
    t = sum(x['line'] + S['sdT'] * ndtri(cl(x['p'])) for x in L['tot']) / len(L['tot']) if L['tot'] else S['lgT']
    return m, t


_SNAP = {}


def nfl_snap(x, u):
    k = jround(max(-4, min(64, x)) * 4)
    if k not in _SNAP:
        xx = k / 4; f = np.array(SCORE['nfl']['freq']); i = np.arange(len(f))
        c = np.cumsum(f * np.exp(-((i - xx) ** 2) / (2 * 2.4 * 2.4))); _SNAP[k] = c / c[-1]
    c = _SNAP[k]; i = 0
    while i < len(c) - 1 and c[i] < u: i += 1
    return i


def nfl_pick(x):
    f = SCORE['nfl']['freq']; best, bv = 0, -1
    for i in range(len(f)):
        v = f[i] * math.exp(-((i - x) ** 2) / (2 * 1.6 * 1.6))
        if v > bv: bv, best = v, i
    return best


def normal_finals(sport, L):
    S = SCORE[sport]; m, t = centre(S, L); z = draws(4).reshape(N, 4); F = {}
    r = S['rho'] * (1 if m >= 0 else -1); q = math.sqrt(1 - r * r)
    zm = z[:, 0]; zt = r * zm + q * z[:, 1]
    H = (t + S['sdT'] * zt + m + S['sdM'] * zm) / 2; A = (t + S['sdT'] * zt - m - S['sdM'] * zm) / 2
    U2, U3 = Phi(z[:, 2]), Phi(z[:, 3])
    for n in range(N):
        if sport == 'nfl': h, a = nfl_snap(H[n], U2[n]), nfl_snap(A[n], U3[n])
        else: h, a = jround(H[n]), jround(A[n])
        if h == a:
            hw = z[n, 2] + z[n, 3] > -m / S['sdM'] * 1.4
            if sport == 'nfl':
                if hw: h += 6 if z[n, 3] > 0.5 else 3
                else: a += 6 if z[n, 3] > 0.5 else 3
            else:
                ex = 9 + jround(abs(z[n, 3]) * 3); h += jround(ex / 2); a += ex - jround(ex / 2)
                if hw: h += 2 + jround(abs(z[n, 2]) * 2)
                else: a += 2 + jround(abs(z[n, 2]) * 2)
        F[(h, a)] = F.get((h, a), 0) + 1 / N
    eh, ea = (t + m) / 2, (t - m) / 2
    pick = (nfl_pick(eh), nfl_pick(ea)) if sport == 'nfl' else (jround(eh), jround(ea))
    return F, pick


def nhl_finals(lh, la):
    S = SCORE['nhl']; K = 14
    pm = lambda l: [math.exp(-l) * l ** k / math.factorial(k) for k in range(K)]
    X, Y, F = pm(lh), pm(la), {}; w = lh / (lh + la)
    def add(h, a, p): F[(h, a)] = F.get((h, a), 0) + p
    for i in range(K):
        for j in range(K):
            p = X[i] * Y[j]; d = i - j
            if p < 1e-9: continue
            if abs(d) == 1:
                ti, tj = (i, j + 1) if d > 0 else (i + 1, j); pt = p * S['tie']
                add(ti + 1, tj, pt * w); add(ti, tj + 1, pt * (1 - w))
                add(*((i + 1, j) if d > 0 else (i, j + 1)), p * (1 - S['tie']) * S['en1']); add(i, j, p * (1 - S['tie']) * (1 - S['en1']))
            elif abs(d) == 2:
                add(*((i + 1, j) if d > 0 else (i, j + 1)), p * S['en2']); add(i, j, p * (1 - S['en2']))
            elif d == 0: add(i + 1, j, p * w); add(i, j + 1, p * (1 - w))
            else: add(i, j, p)
    return F


def fsum(F, f): return sum(p for (h, a), p in F.items() if f(h, a))


def nhl_score(L):
    ph = L['ml'] if L['ml'] is not None else 0.5; tl = L['tot'][0] if L['tot'] else None
    lo, hi, s, F = 2.5, 9.5, 0.5, None
    for _ in range(16 if tl else 1):
        T = (lo + hi) / 2 if tl else 6.1; s0, s1 = 0.25, 0.75
        for _ in range(16):
            s = (s0 + s1) / 2; F = nhl_finals(T * s, T * (1 - s))
            if fsum(F, lambda h, a: h > a) < ph: s0 = s
            else: s1 = s
        if tl:
            if fsum(F, lambda h, a: h + a > tl['line']) < tl['p']: lo = T
            else: hi = T
    fav_home = fsum(F, lambda h, a: h > a) >= 0.5
    best = max(((k, p) for k, p in F.items() if (k[0] > k[1]) == fav_home), key=lambda x: x[1])[0]
    return F, best


def score(sport, L):
    """L: {sp: [{line: home handicap, p: home covers}], tot: [{line, p: over}], ml: home win chance} -> (home, away, p home wins)."""
    F, (h, a) = nhl_score(L) if sport == 'nhl' else normal_finals(sport, L)
    ph = fsum(F, lambda x, y: x > y); fav_home = ph >= 0.5; step = 3 if sport == 'nfl' else 1
    if fav_home and h <= a: h = a + step
    if not fav_home and a <= h: a = h + step
    return h, a, ph


def row(sport, day, game, L, ah, aa, keys):
    if not (L['sp'] or L['tot'] or L['ml'] is not None): return None
    h, a, ph = score(sport, L)
    return dict(d=day, g=game, ph=int(h), pa=int(a), p=round(ph if h > a else 1 - ph, 3), ah=int(ah), aa=int(aa), k=[k for k, _ in keys])


def lines_from_log(P, home, away, kinds):
    """Game legs of one game from a board picks log -> L (book no-vig chances; alt rungs left out)."""
    L = dict(sp=[], tot=[], ml=None)
    bp = lambda x: float(x.pb) if 'pb' in x and x.pb == x.pb else float(x.p)
    alt = P['alt'].fillna(False).astype(bool) if 'alt' in P else pd.Series(False, index=P.index)
    for _, x in P[~alt].iterrows():
        if x.kind == kinds['sp'] and x.line == x.line:
            L['sp'].append(dict(line=float(x.line), p=bp(x)) if x.side == home else dict(line=-float(x.line), p=1 - bp(x)))
        elif x.kind == 'Total' and x.line == x.line:
            L['tot'].append(dict(line=float(x.line), p=bp(x) if x.side == 'Over' else 1 - bp(x)))
        elif x.kind == 'Moneyline':
            if x.side == home: L['ml'] = bp(x)
            elif x.side == away and L['ml'] is None: L['ml'] = 1 - bp(x)
    return L


def nba_rows(logs, keys_of):
    """logs {day: picks csv} (nbamodel/odds graded_logs) -> graded games."""
    G = pd.read_csv(os.path.join(ROOT, 'nba_data', 'games.csv')).set_index('game_id')
    out = []
    for day, f in sorted(logs.items()):
        P = pd.read_csv(f); P = P[P.kind.isin(['Spread', 'Total', 'Moneyline'])]
        for gid, pg in P.groupby('gid'):
            gid = int(gid)
            if gid not in G.index or G.loc[gid, 'hs'] != G.loc[gid, 'hs']: continue
            away, home = pg.game.iloc[0].split(' @ ')
            r = row('nba', day, pg.game.iloc[0], lines_from_log(pg, home, away, {'sp': 'Spread'}), G.loc[gid, 'hs'], G.loc[gid, 'as_'], keys_of(day))
            if r: out.append(r)
    return out


def nhl_rows(logs, games, keys_of):
    """logs {day: picks csv}, games: nhlmodel.data load()[0] -> graded games (puck lines left out: the page uses moneyline + total)."""
    out = []
    for day, f in sorted(logs.items()):
        P = pd.read_csv(f); P = P[P.kind.isin(['Total', 'Moneyline'])]; g = games[games.game_date == day]
        for game, pg in P.groupby('game'):
            away, home = game.split(' @ '); m = g[(g.home == home) & (g.away == away)]
            if not len(m): continue
            r = row('nhl', day, game, lines_from_log(pg, home, away, {'sp': 'Puck line'}), m.home_score.iloc[0], m.away_score.iloc[0], keys_of(day))
            if r: out.append(r)
    return out


def nfl_rows(G, keys_of, since='2026-11-12'):
    """The last odds snapshot before each kickoff (Fanatics from books.SINCE when it has the game, else DraftKings), no-vig,
    against nflverse finals G (nflmodel.model.G)."""
    import books as BK
    fs = sorted(glob.glob(os.path.join(ROOT, 'odds_log', 'snapshots', '*.csv')))
    if not fs: return []
    S = pd.concat([pd.read_csv(f) for f in fs], ignore_index=True)
    S = S[S.book.isin(['fanatics', 'draftkings'])]
    S = S[pd.to_datetime(S.taken_at, format='%Y-%m-%dT%H%MZ', utc=True) < pd.to_datetime(S.kickoff, utc=True)]
    S['day'] = pd.to_datetime(S.kickoff, utc=True).dt.tz_convert('America/New_York').dt.strftime('%Y-%m-%d')
    g = G[G.result.notna()].copy(); g['day'] = g.gameday.astype(str).str[:10]
    out = []
    for (home, away, day), q in S[S.day >= since].groupby(['home_team', 'away_team', 'day']):
        m = g[(g.home_team == home) & (g.away_team == away) & (g.day == day)]
        if not len(m): continue
        bk = 'fanatics' if day >= BK.SINCE and (q.book == 'fanatics').any() else 'draftkings'
        q = q[q.book == bk]; q = q[q.taken_at == q.taken_at.max()]
        L = dict(sp=[], tot=[], ml=None)
        def nv(a, b): ia, ib = 1 / _dec(a), 1 / _dec(b); return ia / (ia + ib)
        sp = q[q.market == 'spread']; hs, as_ = sp[sp.side == home], sp[sp.side == away]
        if len(hs) and len(as_): L['sp'].append(dict(line=float(hs.point.iloc[0]), p=nv(hs.price.iloc[0], as_.price.iloc[0])))
        tt = q[q.market == 'total']; o, u = tt[tt.side == 'Over'], tt[tt.side == 'Under']
        if len(o) and len(u): L['tot'].append(dict(line=float(o.point.iloc[0]), p=nv(o.price.iloc[0], u.price.iloc[0])))
        ml = q[q.market == 'moneyline']; mh, ma = ml[ml.side == home], ml[ml.side == away]
        if len(mh) and len(ma): L['ml'] = nv(mh.price.iloc[0], ma.price.iloc[0])
        r = row('nfl', day, f'{away} @ {home}', L, m.home_score.iloc[0], m.away_score.iloc[0], keys_of(day))
        if r: out.append(r)
    return out


def _dec(a): a = float(a); return 1 + a / 100 if a > 0 else 1 + 100 / -a
