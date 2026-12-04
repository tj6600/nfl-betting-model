"""Projected legs for the Ladder Challenge (Thomas, 2026-12-04): before a game's player lines are posted, project each
regular's stat against that opponent and the chance he clears an alt rung, and guess the price the book will post.

Free: only the box scores saved in nba_data/ and nhl_data/, plus the schedule (NBA: nba_data/schedule.csv; NHL: ESPN's
free scoreboard). A projected leg is shown with a "wait for lines" marker; when the real line is posted the ladder
re-picks from the real board, so a projection is never bet on its own.

- mean: recency-weighted average of the player's last 15 games (half-life 5), times an opponent factor (what that team
  allowed per game over its last 15, against the league average; half the gap is used)
- NBA chance: normal around the mean, spread from the player's own last 20 games; NHL shots: negative binomial (size 8)
- guessed price: the chance plus the book's usual margin on alt rungs (about 5 points), as American odds
"""
import os, math, glob
import datetime as dt
import numpy as np
import pandas as pd

ROOT = os.path.dirname(os.path.abspath(__file__))
NBA_GRID = {'pts': ('points', [10, 15, 20, 25, 30]), 'reb': ('rebounds', [4, 6, 8, 10, 12]), 'ast': ('assists', [2, 4, 6, 8, 10])}
NHL_GRID = [1, 2, 3, 4]
P_LO, P_HI = 0.62, 0.93
MARGIN = 0.05      # alt rungs are priced about 5 points above how often they hit (ladder replay, 2026-12-04)
NB_R = 8.0


def _ewm(x, hl=5):
    x = np.asarray(x, float)
    w = 0.5 ** (np.arange(len(x))[::-1] / hl)
    return float((w * x).sum() / w.sum())


def price_of(p):
    q = min(0.97, p + MARGIN)
    return int(round(-100 * q / (1 - q) / 5) * 5)


def _norm_sf(z): return 0.5 * math.erfc(z / math.sqrt(2))


def _opp_factor(box, team_col, opp, stat, before, n=15):
    """What `opp` allowed per game in `stat` over its last n games before `before`, against the league average."""
    b = box[box.date < before]
    per = b.groupby(['game_id', 'opp', 'date'])[stat].sum().reset_index()   # opponent = the team that allowed it
    lg = per[stat].mean()
    o = per[per.opp == opp].sort_values('date').tail(n)
    if len(o) < 5 or not lg: return 1.0
    return float(1 + 0.5 * (o[stat].mean() / lg - 1))


# ---------------- NBA
def nba_box():
    p = pd.read_csv(os.path.join(ROOT, 'nba_data', 'players.csv.gz'))
    p = p[p.season == p.season.max()]
    return p[~p.dnp.astype(bool) & p['min'].notna()].copy()


def nba_project(box, team, opp, before, game, start):
    """Projected legs for `team`'s regulars against `opp` in a game on date `before` (ISO)."""
    out = []
    b = box[box.date < before]
    tg = b[b.team == team]
    if not len(tg): return out
    last2 = set(tg.sort_values('date').game_id.unique()[-2:])
    for pid, g in tg.groupby('pid'):
        g = g.sort_values('date')
        if not set(g.game_id) & last2 or len(g) < 6: continue
        if g['min'].tail(5).mean() < 26: continue
        name = g.name.iloc[-1]
        for stat, (word, grid) in NBA_GRID.items():
            x = g[stat].tail(15).values
            mu = _ewm(x) * _opp_factor(box, 'team', opp, stat, before)
            sd = max(float(np.std(g[stat].tail(20).values)), 0.2 * mu + 1.0)
            for k in grid:
                p = _norm_sf((k - 0.5 - mu) / sd)
                if P_LO <= p <= P_HI:
                    out.append(dict(sport='NBA', id=f'proj-{pid}-{stat}-{k}', label=f'{name} {k}+ {word}', kind=f'Alt {word}', game=game,
                                    start=start, p=round(p, 4), price=price_of(p), who=name, note=f'we expect {mu:.1f} {word} vs {opp}'))
    return out


def nba_schedule(now, days=7):
    """Upcoming NBA games from ESPN's free scoreboard (the saved schedule lists future games as TBD)."""
    from nhlmodel.espn import _get
    rows = []
    for i in range(days + 1):
        day = (now + dt.timedelta(days=i)).strftime('%Y%m%d')
        try:
            d = _get(f'https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard?dates={day}')
        except Exception as e:
            print('Ladder: NBA schedule for', day, 'skipped:', e); continue
        for ev in d.get('events', []):
            c = ev['competitions'][0]
            if c['status']['type']['name'] != 'STATUS_SCHEDULED': continue
            side = {t['homeAway']: t['team']['abbreviation'] for t in c['competitors']}
            rows.append(dict(start=ev['date'], home=side['home'], away=side['away']))
    return rows


def nba_legs(now, days=7, have=()):
    from zoneinfo import ZoneInfo
    et = ZoneInfo('America/New_York')
    out, box = [], None
    for r in nba_schedule(now, days):
        t = pd.Timestamp(r['start'])
        if t <= now or t > now + dt.timedelta(days=days): continue
        game = f"{r['away']} @ {r['home']}"
        if game in have: continue   # the real board already prices this game
        box = nba_box() if box is None else box
        day, start = str(t.tz_convert(et).date()), t.tz_convert('UTC').strftime('%Y-%m-%dT%H:%M:%SZ')
        out += nba_project(box, r['home'], r['away'], day, game, start) + nba_project(box, r['away'], r['home'], day, game, start)
    return out


# ---------------- NFL: the week's projections the yards model saves for every regular (index.html td-data 'proj' and
# 'ydist', the same numbers the page's Refresh odds uses), priced at milestone rungs like the books' alt lines
NFL_GRID = {'rush': ('rush yds', [25, 40, 50, 60, 70, 80, 100]), 'rec': ('rec yds', [15, 25, 40, 50, 60, 70, 80, 100]),
            'recs': ('receptions', [2, 3, 4, 5, 6, 7]), 'pass': ('pass yds', [175, 200, 225, 250, 275, 300])}


def _p_over(dist, mu, line):
    e = dist['edges']; b = int(np.digitize([mu], e)[0]) - 1
    keys = sorted(int(k) for k in dist['r'])
    r = np.asarray(dist['r'][str(min(keys, key=lambda k: abs(k - b)))])
    return float(1 - np.searchsorted(r, line / mu, side='right') / len(r))


def nfl_legs(now, days=7, have=()):
    import bank
    D = bank._data('index.html', 'td-data')
    if not D or not D.get('proj') or not D.get('ydist'): return []
    starts, out = D.get('starts') or {}, []
    for x in D['proj']:
        if not x.get('regular') or x.get('risky') or x['kind'] not in NFL_GRID or x['game'] in have: continue
        st = starts.get(x['game'])
        if not st or not now < pd.Timestamp(st) <= now + dt.timedelta(days=days): continue
        word, grid = NFL_GRID[x['kind']]
        mu = float(x['projection'])
        if mu <= 0: continue
        for k in grid:
            p = _p_over(D['ydist'][x['kind']], mu, k - 0.5)
            if P_LO <= p <= P_HI:
                out.append(dict(sport='NFL', id=f"proj-{x['pid']}-{x['kind']}-{k}", label=f"{x['name']} {k}+ {word}", kind='Milestone', game=x['game'],
                                start=st, p=round(p, 4), price=price_of(p), who=x['name'], note=f"we expect {mu:.0f} {word} vs {x['opp']}" if x['kind'] != 'recs' else f"we expect {mu:.1f} catches vs {x['opp']}"))
    return out


# ---------------- NHL
def nhl_box():
    d = sorted(glob.glob(os.path.join(ROOT, 'nhl_data', '[0-9]' * 4)))[-1]
    s = pd.read_csv(os.path.join(d, 'skaters.csv.gz'))
    s = s.rename(columns={'game_date': 'date'})
    return s[s.toi.notna()].copy()


def _toi(v):
    if isinstance(v, str) and ':' in v:
        m, s = v.split(':'); return int(m) + int(s) / 60
    return float(v) / (60 if float(v) > 100 else 1)


def nhl_project(box, team, opp, before, game, start):
    from nhlmodel.stats import nb_cdf
    out = []
    b = box[box.date < before]
    tg = b[b.team == team]
    if not len(tg): return out
    last = tg.sort_values('date').game_id.unique()[-1]
    for pid, g in tg.groupby('player_id'):
        g = g.sort_values('date')
        if last not in set(g.game_id) or len(g) < 6: continue
        if g.toi.map(_toi).tail(5).mean() < 14: continue
        name = g.full_name.iloc[-1] if 'full_name' in g and isinstance(g.full_name.iloc[-1], str) else g.player_name.iloc[-1]
        mu = _ewm(g.sog.tail(15).values) * _opp_factor(box, 'team', opp, 'sog', before)
        for k in NHL_GRID:
            p = float(1 - nb_cdf(k - 1, mu, NB_R)[0])
            if P_LO <= p <= P_HI:
                out.append(dict(sport='NHL', id=f'proj-{pid}-sog-{k}', label=f'{name} {k}+ shots', kind='Alt shots', game=game,
                                start=start, p=round(p, 4), price=price_of(p), who=name, note=f'we expect {mu:.1f} shots vs {opp}'))
    return out


def nhl_legs(now, days=7, have=()):
    from nhlmodel import espn as E
    from zoneinfo import ZoneInfo
    et = ZoneInfo('America/New_York')
    box, out = nhl_box(), []
    for i in range(days + 1):
        day = (now.astimezone(et) + dt.timedelta(days=i)).date()
        try:
            s = E.scoreboard(day)
        except Exception as e:
            print('Ladder: NHL schedule for', day, 'skipped:', e); continue
        for r in s.itertuples():
            t = pd.Timestamp(r.start)
            if t <= now or getattr(r, 'status', 'STATUS_SCHEDULED') != 'STATUS_SCHEDULED': continue
            game = f'{r.away} @ {r.home}'
            if game in have: continue
            start = t.tz_convert('UTC').strftime('%Y-%m-%dT%H:%M:%SZ')
            out += nhl_project(box, r.home, r.away, str(day), game, start) + nhl_project(box, r.away, r.home, str(day), game, start)
    return out


def legs(now, days=7, have=()):
    out = []
    for f in (nfl_legs, nba_legs, nhl_legs):
        try:
            out += f(now, days, have)
        except Exception as e:
            import traceback; traceback.print_exc(); print('Ladder: projections skipped for', f.__name__, e)
    for L in out:
        L.update(projected=True, book='Fanatics', day=None)
    return out
