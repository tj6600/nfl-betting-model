"""How weather has moved NFL game totals (2018-2025, playoffs included), for the board's Weather tab.

Totals: each outdoor game's points against its closing total (games.csv), split by game-time wind and temperature
(games.csv's own readings) and by rain (Open-Meteo archive, 1+ mm over the 3 hours from kickoff; data/weather.csv,
built by nflmodel.weather.build()). Pushes (points == total) are left out of the Under rate. Indoor games are the
baseline. Player props come from odds_log/weather_props.json (scripts/weather_props_backtest.py).

Writes odds_log/weather_history.json. Free: no odds credits.
python scripts/weather_history.py
"""
import sys, os, json; sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..'))
import pandas as pd
from nflmodel.model import G

ROOT = os.path.join(os.path.dirname(__file__), '..')
g = G[(G.season >= 2018) & (G.season <= 2025) & G.result.notna() & G.total_line.notna()].copy()
g['pts'] = g.away_score + g.home_score
g['d'] = g.pts - g.total_line
wx_path = os.path.join(ROOT, 'data', 'weather.csv')
if os.path.exists(wx_path):
    g = g.merge(pd.read_csv(wx_path)[['game_id', 'wx_precip']], on='game_id', how='left')
else:
    g['wx_precip'] = float('nan')
indoor = g.roof.isin(['dome', 'closed'])
out = g[~indoor]


def row(label, x):
    x = x[x.d != 0]
    return dict(label=label, n=int(len(x)), under=round(float((x.d < 0).mean()) * 100, 1) if len(x) else None,
                vs_total=round(float(x.d.mean()), 1) if len(x) else None, pts=round(float(x.pts.mean()), 1) if len(x) else None)


totals = [row('Indoors (dome or closed roof)', g[indoor]), row('Outdoors, all', out)]
totals += [row(f'Wind {lo}-{hi - 1} mph' if hi < 99 else f'Wind {lo}+ mph', out[(out.wind >= lo) & (out.wind < hi)]) for lo, hi in [(0, 10), (10, 15), (15, 20), (20, 99)]]
totals += [row('Below 20°F', out[out.temp < 20]), row('20-31°F', out[(out.temp >= 20) & (out.temp < 32)]), row('32-39°F', out[(out.temp >= 32) & (out.temp < 40)]),
           row('40°F and up', out[out.temp >= 40])]
if out.wx_precip.notna().any():
    totals += [row('Rain (1+ mm in the first 3 hours)', out[out.wx_precip >= 1]), row('Dry', out[out.wx_precip.notna() & (out.wx_precip < 1)])]
props = json.load(open(os.path.join(ROOT, 'odds_log', 'weather_props.json')))
res = dict(seasons='2018-2025', totals=totals,
           props={k: {b: dict(n=v['n'], ratio=v['ratio']) for b, v in p['buckets'].items()} for k, p in props.items()},
           coefs={k: {c: dict(est=v['est'], use=v['use']) for c, v in p['coef'].items()} for k, p in props.items()})
json.dump(res, open(os.path.join(ROOT, 'odds_log', 'weather_history.json'), 'w'), indent=1)
for t in totals: print(t)
print('wrote odds_log/weather_history.json')
