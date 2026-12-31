"""Fit and backtest the NBA game simulation (same model as the NFL and NHL ones, nflmodel/sim.py). No odds credits.

Hidden numbers per game, from the free hoopR box scores and the lines they carry (nba_data/games.csv: spreads every season,
totals in 2021-22, 2022-23 and from 2025-26; DraftKings from 2025-26, consensus before):
  mar   home margin minus the spread's expected margin, as a normal score
  tot   total points minus the total line (games without a total line leave it out)
  pts, reb, ast, fg3m, pra   a regular's stat minus what was expected (recency-weighted average scaled by his team's implied
        points), by position group G / F / C
Every pair in a game is grouped (same player / teammates / opponents, stats, positions) and correlated, as in
scripts/sim_fit.py. Thomas asked for it on 2026-11-24, when NBA came back.

  python scripts/nba_sim_fit.py                 # fit -> board/site/sim_tables.js (nba) + nflmodel/sim_nba.json
  python scripts/nba_sim_fit.py --backtest      # also writes odds_log/backtest/nba_sim_backtest.md
"""
import argparse, json, os, sys
import numpy as np, pandas as pd
sys.path.insert(0, os.path.dirname(__file__)); sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..'))
import sim_fit as F
from sim_backtest import report, sim_p
from nflmodel.sim import Phi
from nbamodel import data as D
from nbamodel.props import POSG

ROOT = os.path.join(os.path.dirname(__file__), '..')
HALF = 10.0
STATS = ['pts', 'reb', 'ast', 'fg3m', 'pra']


def variables(seasons=(2025, 2026, 2027), per_pos_stat=True):
    G, P, _ = D.load()
    g = G[G.hs.notna() & G.spread.notna() & G.season.isin(seasons)].copy()
    g['exp_margin'] = -g.spread
    g['result'] = g.hs - g.as_; g['tot'] = g.hs + g.as_
    lg_tot = g.groupby('season').tot.transform('mean')
    g['total_line'] = g.total.where(g.total.notna(), np.nan)
    tl = g.total_line.fillna(lg_tot)   # player expectations only; tot itself needs a real line
    P = P[P.season.isin(seasons)].copy(); P['pra'] = P.pts + P.reb + P.ast
    P['played'] = (~P.dnp.astype(bool)) & (P['min'] > 0)
    P = P[P.played].sort_values(['date', 'game_id'])
    al = 1 - 0.5 ** (1 / HALF); grp = P.groupby('pid')
    for c in STATS + ['min']: P[f'h_{c}'] = grp[c].transform(lambda x: x.shift(1).ewm(alpha=al).mean())
    P['n'] = grp.cumcount()
    ctx = pd.concat([pd.DataFrame({'game_id': g.game_id, 'team': g.home, 'imp': tl / 2 + g.exp_margin / 2}),
                     pd.DataFrame({'game_id': g.game_id, 'team': g.away, 'imp': tl / 2 - g.exp_margin / 2})])
    s = P.merge(ctx, on=['game_id', 'team']); s = s[(s.n >= 5) & (s.h_min >= 15)].copy()
    s['pg'] = s.pos.map(POSG).fillna('F')
    s['impc'] = (s.imp - s.imp.mean()) / s.imp.mean()
    rows = []
    for (pos, st), d in ((k, s[s.pg == k[0]]) for k in [(p, t) for p in ('G', 'F', 'C') for t in STATS]):
        if len(d) < 500: continue
        X = np.c_[np.ones(len(d)), d[f'h_{st}'], d[f'h_{st}'] * d.impc, d[f'h_{st}'] * (d['h_min'] - 30) / 30]
        res = d[st].values - X @ F.ols(X, d[st].values)
        dec = pd.Series(pd.qcut(X[:, 1], 6, labels=False, duplicates='drop'), index=d.index)
        rows.append(pd.DataFrame({'game_id': d.game_id.values, 'game_date': d.date.values, 'team': d.team.values, 'pid': d.pid.values, 'pos': pos,
                                  'stat': st, 'z': F.nscore(res, dec)}))
    gm = pd.DataFrame({'game_id': g.game_id, 'game_date': g.date, 'team': g.home, 'pid': 'GAME', 'pos': '', 'stat': 'mar',
                       'z': F.nscore((g.result - g.exp_margin).values)})
    gt_ = g[g.total_line.notna()]
    gt = pd.DataFrame({'game_id': gt_.game_id, 'game_date': gt_.date, 'team': gt_.home, 'pid': 'GAME', 'pos': '', 'stat': 'tot',
                       'z': F.nscore((gt_.tot - gt_.total_line).values)})
    V = pd.concat(rows + [gm, gt], ignore_index=True)
    V = V.merge(g[['game_id', 'home', 'exp_margin']].rename(columns={'home': 'home_team', 'exp_margin': 'spread_line'}), on='game_id')
    V['home'] = V.team == V.home_team; V['td'] = np.nan; V['c'] = np.nan
    return V


def pairs(V):
    """sim_fit.pairs needs both mar and tot in every game; games without a total line keep only their mar pairs."""
    have = V[V.stat == 'tot'].game_id.unique()
    A = F.pairs(V[V.game_id.isin(have)])
    nt = V[~V.game_id.isin(have)]
    pl = nt[~nt.stat.isin(['mar', 'tot'])].reset_index(drop=True); pl['i'] = np.arange(len(pl))
    B = pl.merge(pl, on='game_id', suffixes=('_a', '_b')); B = B[B.i_a < B.i_b]
    ta = B.stat_a + ':' + B.pos_a; tb = B.stat_b + ':' + B.pos_b
    rel = np.where(B.pid_a == B.pid_b, 'self', np.where(B.team_a == B.team_b, 'tm', 'opp'))
    sw = ta > tb
    B['key'] = np.where(sw, tb, ta) + '|' + np.where(sw, ta, tb) + '|' + rel
    for c in ['z', 'td', 'c']:
        a, b = B[f'{c}_a'].values, B[f'{c}_b'].values
        B[f'{c}1'] = np.where(sw, b, a); B[f'{c}2'] = np.where(sw, a, b)
    mar = nt[nt.stat == 'mar'].set_index('game_id').z
    pg = pl.join(mar.rename('mar'), on='game_id')
    sign = np.where(pg.home, 1.0, -1.0)
    C = pd.DataFrame({'key': pg.stat + ':' + pg.pos + '|mar|tm', 'z1': pg.z, 'td1': np.nan, 'c1': np.nan, 'z2': pg.mar * sign, 'td2': np.nan, 'c2': np.nan})
    return pd.concat([A, B[['key', 'z1', 'td1', 'c1', 'z2', 'td2', 'c2']], C], ignore_index=True)


def fit(V):
    return F.fit_rho(pairs(V))


def backtest(V, split, per_game=40, seed=5):
    """Random 2-4 leg same-game parlays on games from split on, using correlations fit before it."""
    R = {k: v[0] for k, v in fit(V[V.game_date < split]).items()}
    T = V[V.game_date >= split]; rng = np.random.default_rng(seed); rows = []
    for gid, d in T.groupby('game_id'):
        fav = d.spread_line.iloc[0] >= 0; home = d.home_team.iloc[0]
        cand = d.to_dict('records')
        if len(cand) < 6: continue
        for _ in range(per_game):
            k = int(rng.choice([2, 2, 3, 3, 4])); idx = rng.choice(len(cand), k, replace=False)
            legs, seen = [], set()
            for i in idx:
                v = cand[i]
                if (v['pid'], v['stat']) in seen: continue
                seen.add((v['pid'], v['stat']))
                s = int(rng.choice([1, -1]))
                t = 0.0 if v['stat'] in ('mar', 'tot') else float(rng.choice([-0.8, -0.4, 0.0, 0.4]))
                if s < 0: t = -t
                legs.append(dict(stat=v['stat'], pos=v['pos'], pid=v['pid'], team=v['team'], home=v['team'] == home, fav=fav, dir=s,
                                 p=float(1 - Phi(t)) if s > 0 else float(Phi(t)), hit=(v['z'] > t) if s > 0 else (v['z'] < t)))
            if len(legs) < 2: continue
            rows.append(dict(k=len(legs), hit=float(all(l['hit'] for l in legs)), p_ind=float(np.prod([l['p'] for l in legs])), p_sim=sim_p(legs, R)))
    return pd.DataFrame(rows)


def main():
    ap = argparse.ArgumentParser(); ap.add_argument('--backtest', action='store_true'); ap.add_argument('--split', default='2026-01-15')
    a = ap.parse_args()
    V = variables()
    R = fit(V)
    doc = {'seasons': sorted(V.game_date.str[:4].unique().tolist()), 'games': int(V.game_id.nunique()), 'rho': {k: v[0] for k, v in sorted(R.items())},
           'n': {k: v[1] for k, v in sorted(R.items())}}
    json.dump(doc, open(os.path.join(ROOT, 'nflmodel', 'sim_nba.json'), 'w'), indent=0)
    print(len(R), 'pair groups from', doc['games'], 'games')
    for k in sorted(R, key=lambda k: -abs(R[k][0]))[:30]: print(f'  {k:28s} {R[k][0]:+.3f}  n={R[k][1]}')
    F.write_js(os.path.join(ROOT, 'board', 'site', 'sim_tables.js'), nba=doc)
    if a.backtest:
        B = backtest(V, a.split)
        L = ['# NBA game simulation backtest', '', f'Fit on games before {a.split}, tested on the rest (hoopR box scores and their spread/total lines). '
             'Generated by scripts/nba_sim_fit.py --backtest; no odds credits.', ''] + report(B, f'Random 2–4 leg same-game parlays, games from {a.split} on')
        os.makedirs(os.path.join(ROOT, 'odds_log', 'backtest'), exist_ok=True)
        out = os.path.join(ROOT, 'odds_log', 'backtest', 'nba_sim_backtest.md'); open(out, 'w').write('\n'.join(L) + '\n'); print('\n'.join(L))


if __name__ == '__main__':
    main()
