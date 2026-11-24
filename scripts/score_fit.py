"""Fit and check the predicted-score simulation on the Simulation tabs (board/site/sim.js SCORE). No odds credits.

Thomas asked on 2026-11-24 for each game's predicted score and a Simulation tab about how the game plays out. The score comes
from the game's betting lines (spread, total and moneyline chances), so this script measures how spread out real results are
around those lines, and checks the resulting score shapes against past games:
  NFL  nflverse games 2018 on (raw.githubusercontent.com), margin and total spread around the closing lines, and how often each
       team score happens (football scores bunch at 17, 20, 24, 27...)
  NBA  hoopR games with a spread and total (nba_data/games.csv)
  NHL  fastRhockey results with the DraftKings lines ESPN carried (odds_log/nhl/espn_lines.csv); regulation goals Poisson, then
       late-game effects fit to past results: a one-goal game gets tied late (overtime), or an empty-net goal makes a one or
       two-goal lead bigger

  python scripts/score_fit.py        # prints the constants for sim.js and writes odds_log/backtest/score_backtest.md
"""
import json, math, os, sys
import numpy as np, pandas as pd
ROOT = os.path.join(os.path.dirname(__file__), '..'); sys.path.insert(0, ROOT)
NFL_URL = 'https://raw.githubusercontent.com/nflverse/nfldata/master/data/games.csv'
NHL_TIE, NHL_EN1, NHL_EN2 = 0.28, 0.12, 0.40      # share of 1-goal games tied late; empty-net goal on a 1 / 2-goal lead
K = np.arange(14); FAC = np.array([math.factorial(k) for k in K], float)


def nfl():
    g = pd.read_csv(os.environ.get('NFL_GAMES_CSV', NFL_URL))
    g = g[g.home_score.notna() & g.spread_line.notna() & g.total_line.notna() & (g.season >= 2018)]
    m = (g.home_score - g.away_score) - g.spread_line; t = (g.home_score + g.away_score) - g.total_line
    fav = np.sign(g.spread_line); w = np.sign(g.home_score - g.away_score)
    sc = pd.Series(np.r_[g.home_score, g.away_score]).astype(int).value_counts(normalize=True)
    freq = [round(float(sc.get(s, 0)) + 0.0005, 4) for s in range(61)]
    ph = (g.total_line + g.spread_line) / 2; pa = (g.total_line - g.spread_line) / 2
    return dict(games=len(g), sdM=round(m.std(), 2), sdT=round(t.std(), 2), rho=round(float(np.corrcoef(m * fav.replace(0, 1), t)[0, 1]), 3),
                fav=float((fav == w)[fav != 0].mean()), mae=float(np.r_[abs(g.home_score - ph), abs(g.away_score - pa)].mean()),
                ot=float(g.overtime.mean()), freq=freq)


def nba():
    g = pd.read_csv(os.path.join(ROOT, 'nba_data', 'games.csv'))
    g = g[g.hs.notna() & g.spread.notna() & g.total.notna()]
    m = (g.hs - g.as_) + g.spread; t = (g.hs + g.as_) - g.total
    fav = np.sign(-g.spread); w = np.sign(g.hs - g.as_)
    ph = (g.total - g.spread) / 2; pa = (g.total + g.spread) / 2
    return dict(games=len(g), sdM=round(m.std(), 2), sdT=round(t.std(), 2), rho=round(float(np.corrcoef(m * fav.replace(0, 1), t)[0, 1]), 3),
                fav=float((fav == w)[fav != 0].mean()), mae=float(np.r_[abs(g.hs - ph), abs(g.as_ - pa)].mean()))


def nhl_finals(lh, la):
    """Final-score chances {(home, away): p} and the overtime chance, as sim.js nhlFinals."""
    A = np.outer(np.exp(-lh) * lh ** K / FAC, np.exp(-la) * la ** K / FAC); F = {}; ot = 0.0; w = lh / (lh + la)
    add = lambda k, p: F.__setitem__(k, F.get(k, 0) + p)
    for i in K:
        for j in K:
            p = A[i, j]; d = i - j
            if p < 1e-9: continue
            if abs(d) == 1:      # one-goal game: tied late (-> overtime, one more goal each way), or an empty-netter
                lo = (i, j + 1) if d > 0 else (i + 1, j); p_t = p * NHL_TIE; ot += p_t
                add((lo[0] + 1, lo[1]), p_t * w); add((lo[0], lo[1] + 1), p_t * (1 - w))
                add((i + 1, j) if d > 0 else (i, j + 1), p * (1 - NHL_TIE) * NHL_EN1); add((i, j), p * (1 - NHL_TIE) * (1 - NHL_EN1))
            elif abs(d) == 2:
                add((i + 1, j) if d > 0 else (i, j + 1), p * NHL_EN2); add((i, j), p * (1 - NHL_EN2))
            elif d == 0:
                ot += p; add((i + 1, j), p * w); add((i, j + 1), p * (1 - w))
            else: add((i, j), p)
    return F, ot


def nhl_solve(ph, po, line):
    lo, hi = 2.5, 9.5
    for _ in range(16):
        T = (lo + hi) / 2; s0, s1 = 0.25, 0.75
        for _ in range(16):
            s = (s0 + s1) / 2; F, _ = nhl_finals(T * s, T * (1 - s))
            if sum(v for (i, j), v in F.items() if i > j) < ph: s0 = s
            else: s1 = s
        if sum(v for (i, j), v in F.items() if i + j > line) < po: lo = T
        else: hi = T
    return T * s, T * (1 - s)


def nhl():
    from nhlmodel.data import load
    g = load()[0]
    L = pd.read_csv(os.path.join(ROOT, 'odds_log', 'nhl', 'espn_lines.csv')).dropna(subset=['ml_home', 'ml_away', 'total', 'over', 'under'])
    L = L.drop_duplicates(['game_date', 'home', 'away'])
    ip = lambda a: np.where(a < 0, -a / (np.abs(a) + 100), 100 / (np.abs(a) + 100))
    a, b = ip(L.ml_home.values), ip(L.ml_away.values); L['ph'] = a / (a + b)
    a, b = ip(L.over.values), ip(L.under.values); L['po'] = a / (a + b)
    g = g.merge(L, on=['game_date', 'home', 'away'])
    M = {}; ot = 0.0; pick = 0; mae = []; mode = 0
    for r in g.itertuples():
        lh, la = nhl_solve(r.ph, r.po, r.total); F, o = nhl_finals(lh, la); ot += o
        for (i, j), v in F.items(): k = max(-4, min(4, i - j)); M[k] = M.get(k, 0) + v
        fh = r.ph >= 0.5; pick += (r.home_score > r.away_score) == fh
        top = max(((k, v) for k, v in F.items() if (k[0] > k[1]) == fh), key=lambda x: x[1])[0]
        mode += top == (r.home_score, r.away_score)
        eh = sum(v * i for (i, j), v in F.items()); ea = sum(v * j for (i, j), v in F.items()); mae += [abs(r.home_score - eh), abs(r.away_score - ea)]
    n = len(g); act = (g.home_score - g.away_score).clip(-4, 4).value_counts(normalize=True)
    return dict(games=n, ot=ot / n, ot_act=float(((g.ot + g.so) > 0).mean()), fav=pick / n, mae=float(np.mean(mae)), exact=mode / n,
                margins={int(k): (round(M.get(k, 0) / n, 3), round(float(act.get(k, 0)), 3)) for k in range(-4, 5) if k})


def main():
    F, B, H = nfl(), nba(), nhl()
    pct = lambda x: f'{x * 100:.1f}%'
    L = ['# Predicted score backtest', '', 'Generated by scripts/score_fit.py (no odds credits). Scores come from each game\'s betting lines, so this shows how '
         'well the lines\' implied score and its spread match real results.', '',
         '| | Games | Favorite won | Team score off by (avg) | Spread of margin | Spread of total |', '|---|---|---|---|---|---|',
         f"| NFL 2018 on | {F['games']:,} | {pct(F['fav'])} | {F['mae']:.1f} pts | {F['sdM']} | {F['sdT']} |",
         f"| NBA | {B['games']:,} | {pct(B['fav'])} | {B['mae']:.1f} pts | {B['sdM']} | {B['sdT']} |",
         f"| NHL 2025-26 on | {H['games']:,} | {pct(H['fav'])} | {H['mae']:.2f} goals | | |", '',
         f"NHL overtime: simulated {pct(H['ot'])}, actual {pct(H['ot_act'])}. The single likeliest final score was exactly right in {pct(H['exact'])} of games.", '',
         '| NHL home margin | Simulated | Actual |', '|---|---|---|'] + [f'| {k:+d}{"+" if abs(k) == 4 else ""} | {pct(v[0])} | {pct(v[1])} |' for k, v in H['margins'].items()]
    os.makedirs(os.path.join(ROOT, 'odds_log', 'backtest'), exist_ok=True)
    open(os.path.join(ROOT, 'odds_log', 'backtest', 'score_backtest.md'), 'w').write('\n'.join(L) + '\n')
    print('\n'.join(L)); print()
    print('sim.js SCORE =', json.dumps(dict(nfl=dict(sdM=F['sdM'], sdT=F['sdT'], rho=F['rho'], freq=F['freq']), nba=dict(sdM=B['sdM'], sdT=B['sdT'], rho=B['rho']),
                                           nhl=dict(tie=NHL_TIE, en1=NHL_EN1, en2=NHL_EN2))))


if __name__ == '__main__':
    main()
