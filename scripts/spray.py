"""Spray chart data for the player card (board/site/player.js), Thomas 2026-12-04: where a player's shots and throws go.

  python scripts/spray.py [nfl|nba|nhl ...]        (no argument = all three)

Free sources only (no Odds API credits):
  NBA  hoopR-nba-raw per-game JSON (ESPN play-by-play): every field-goal attempt with its court spot (feet; x 0-50 across,
       y from the baseline), made or missed. Cached per game in nba_data/shots_<season>.csv.gz so a daily run only fetches
       new games.
  NHL  fastRhockey-nhl-raw per-game JSON (NHL play-by-play): every shot on goal, goal, miss and block with its rink spot,
       turned so the shooter attacks the right-hand net. Cached in nhl_data/<season>/shots.csv.gz.
  NFL  nflverse play-by-play: QB throws by lane (left, middle, right) and air yards; runs by gap (left end ... right end)
       and yards; targets by lane and air yards with the result. The free data has no exact field spot or route names.

Writes board/site/spray/<sport>/<TEAM>.json, one file per team keyed by player id, which the page loads only when a card
opens. A player is filed under the team he played for most recently.
"""
import os, sys, io, json, gzip, urllib.request, concurrent.futures as cf
import numpy as np, pandas as pd

ROOT = os.path.join(os.path.dirname(__file__), '..')
OUT = os.path.join(ROOT, 'board', 'site', 'spray')
sys.path.insert(0, ROOT)


def _get(url, timeout=90):
    with urllib.request.urlopen(url, timeout=timeout) as r:
        return r.read()


def _write(sport, by_team):
    d = os.path.join(OUT, sport); os.makedirs(d, exist_ok=True)
    keep = set()
    for team, players in by_team.items():
        fn = f'{team}.json'; keep.add(fn)
        with open(os.path.join(d, fn), 'w') as f:
            json.dump(players, f, separators=(',', ':'))
    for fn in os.listdir(d):
        if fn.endswith('.json') and fn not in keep:
            os.remove(os.path.join(d, fn))
    print(f'{sport}: {sum(len(p) for p in by_team.values())} players in {len(by_team)} team files')


def _latest_team(df, pid_col, team_col, order_col):
    return df.sort_values(order_col).groupby(pid_col)[team_col].last()


# ---------------- NBA ----------------
def nba():
    from nbamodel import data as ND
    season = ND.SEASON
    cache = os.path.join(ROOT, 'nba_data', f'shots_{season}.csv.gz')
    P = pd.read_csv(os.path.join(ROOT, 'nba_data', 'players.csv.gz'))
    P = P[(P.season == season) & ~P.dnp.astype(bool)]
    have = pd.read_csv(cache) if os.path.exists(cache) else pd.DataFrame(columns=['game_id', 'date', 'pid', 'x', 'y', 'made', 'pts'])
    todo = sorted(set(P.game_id.astype(int)) - set(have.game_id.astype(int)))
    dates = P.drop_duplicates('game_id').set_index('game_id').date

    def one(gid):
        try:
            g = json.loads(_get(ND.RAW.format(gid)))
        except Exception:
            return None
        rows = []
        for p in g.get('plays') or []:
            if not p.get('shootingPlay') or p.get('pointsAttempted') not in (2, 3):
                continue
            x, y, pid = p.get('coordinate.x.raw'), p.get('coordinate.y.raw'), p.get('participants.0.athlete.id')
            if x is None or y is None or pid is None or not (0 <= x <= 50 and 0 <= y <= 47):
                continue
            rows.append((gid, dates.get(gid), int(pid), round(float(x), 1), round(float(y), 1), int(bool(p.get('scoringPlay'))), int(p['pointsAttempted'])))
        return rows
    new = []
    with cf.ThreadPoolExecutor(12) as ex:
        for r in ex.map(one, todo):
            if r: new.extend(r)
    if new:
        have = pd.concat([have, pd.DataFrame(new, columns=have.columns)], ignore_index=True)
        have.to_csv(cache, index=False, compression='gzip')
    team = _latest_team(P, 'pid', 'team', 'date')
    by = {}
    for pid, s in have.sort_values(['date', 'game_id']).groupby('pid'):
        t = team.get(pid)
        if t is None: continue
        # [x, y, made, 3pt, game date] -- the date lets the card show last 5 / last 10 games
        by.setdefault(t, {})[str(pid)] = [[float(r.x), float(r.y), int(r.made), int(r.pts == 3), str(r.date)[5:]] for r in s.itertuples()]
    _write('nba', by)


# ---------------- NHL ----------------
NHL_EV = {'SHOT': 'S', 'SHOT-ON-GOAL': 'S', 'GOAL': 'G', 'MISSED_SHOT': 'M', 'MISSED-SHOT': 'M', 'BLOCKED_SHOT': 'B', 'BLOCKED-SHOT': 'B'}


def nhl():
    from nhlmodel import data as HD
    season = HD.CURRENT
    d = os.path.join(ROOT, 'nhl_data', str(season))
    cache = os.path.join(d, 'shots.csv.gz')
    S = pd.read_csv(os.path.join(d, 'skaters.csv.gz'))
    have = pd.read_csv(cache) if os.path.exists(cache) else pd.DataFrame(columns=['game_id', 'date', 'pid', 'x', 'y', 'ev'])
    todo = sorted(set(S.game_id.astype(int)) - set(have.game_id.astype(int)))
    dates = S.drop_duplicates('game_id').set_index('game_id').game_date

    def one(gid):
        try:
            g = json.loads(_get(f'{HD.RAW_JSON}/{gid}.json'))
        except Exception:
            return None
        rows = []
        for p in g.get('all_plays') or []:
            ev = NHL_EV.get(str(p.get('event_type', '')).upper())
            pid, x, y = p.get('event_player_1_id'), p.get('x'), p.get('y')
            if not ev or pid is None or x is None or y is None:
                continue
            if ev == 'B':   # a blocked shot's first player is the shooter in this feed; its spot is where it was blocked
                if str(p.get('event_player_1_type')) not in ('Shooter', 'None'):
                    continue
            x, y = float(x), float(y)
            # face the shooter's attacking net to the right: the net he shoots at is the one nearer his shot
            if x < 0:
                x, y = -x, -y
            rows.append((gid, dates.get(gid), int(pid), round(x), round(y), ev))
        return rows
    new = []
    with cf.ThreadPoolExecutor(12) as ex:
        for r in ex.map(one, todo):
            if r: new.extend(r)
    if new:
        have = pd.concat([have, pd.DataFrame(new, columns=have.columns)], ignore_index=True)
        have.to_csv(cache, index=False, compression='gzip')
    team = _latest_team(S, 'player_id', 'team', 'game_date')
    by = {}
    for pid, s in have.sort_values(['date', 'game_id']).groupby('pid'):
        t = team.get(pid)
        if t is None: continue
        by.setdefault(t, {})[str(pid)] = [[int(r.x), int(r.y), r.ev, str(r.date)[5:]] for r in s.itertuples()]
    _write('nhl', by)


# ---------------- NFL ----------------
LANE = {'left': 0, 'middle': 1, 'right': 2}
GAP = {('left', 'end'): 0, ('left', 'tackle'): 1, ('left', 'guard'): 2, ('middle', None): 3,
       ('right', 'guard'): 4, ('right', 'tackle'): 5, ('right', 'end'): 6}


def nfl():
    season = int(os.environ.get('NFL_SEASON', 0)) or _nfl_season()
    url = f'https://github.com/nflverse/nflverse-data/releases/download/pbp/play_by_play_{season}.csv.gz'
    cols = ['game_id', 'play_id', 'week', 'season_type', 'posteam', 'defteam', 'play_type', 'two_point_attempt', 'passer_player_id', 'rusher_player_id',
            'receiver_player_id', 'pass_location', 'air_yards', 'complete_pass', 'interception', 'pass_touchdown', 'run_location',
            'run_gap', 'rushing_yards', 'receiving_yards', 'rush_touchdown', 'qb_scramble', 'sack']
    df = pd.read_csv(io.BytesIO(_get(url, 240)), compression='gzip', usecols=cols, low_memory=False)
    df = df[(df.season_type == 'REG') & (df.two_point_attempt != 1)]
    by = {}

    def put(pid, team, key, item):
        by.setdefault(team, {}).setdefault(pid, {}).setdefault(key, []).append(item)
    team_of = {}
    for c, t in (('passer_player_id', 'posteam'), ('rusher_player_id', 'posteam'), ('receiver_player_id', 'posteam')):
        x = df[df[c].notna()][[c, t, 'week']].rename(columns={c: 'pid'})
        for pid, tm in x.sort_values('week').groupby('pid')[t].last().items():
            team_of[pid] = tm
    # throws: lane, air yards, result C(omplete) I(ncomplete) T(D) X (interception), week
    ps = df[(df.play_type == 'pass') & df.passer_player_id.notna() & df.pass_location.notna() & df.air_yards.notna()]
    for r in ps.itertuples():
        res = 'X' if r.interception == 1 else 'T' if r.pass_touchdown == 1 else 'C' if r.complete_pass == 1 else 'I'
        put(r.passer_player_id, team_of[r.passer_player_id], 'p', [LANE[r.pass_location], int(r.air_yards), res, int(r.week)])
        if isinstance(r.receiver_player_id, str):
            put(r.receiver_player_id, team_of[r.receiver_player_id], 't',
                [LANE[r.pass_location], int(r.air_yards), res, int(r.receiving_yards) if r.complete_pass == 1 and r.receiving_yards == r.receiving_yards else 0, int(r.week)])
    # runs: gap 0-6 (left end .. right end), yards, TD, week (designed runs; scrambles have no gap)
    rs = df[(df.play_type == 'run') & df.rusher_player_id.notna() & df.run_location.notna()]
    for r in rs.itertuples():
        gap = GAP.get((r.run_location, r.run_gap if isinstance(r.run_gap, str) else None))
        if gap is None and r.run_location == 'middle':
            gap = 3
        if gap is None:
            continue
        put(r.rusher_player_id, team_of[r.rusher_player_id], 'r', [gap, int(r.rushing_yards) if r.rushing_yards == r.rushing_yards else 0, int(r.rush_touchdown == 1), int(r.week)])
    try:
        nfl_matchup(df, season, by, team_of)
    except Exception as e:   # noqa: BLE001  (the spray charts still ship without the defense overlay)
        print(f'nfl matchup: skipped ({type(e).__name__}: {e})')
    _write('nfl', by)


# ---------------- NFL: receiver/QB vs the opponent's defense (Thomas, 2026-12-04) ----------------
# A comparison, not a prediction. This season: where each defense gives up catches (lane x depth, from pbp) and how often
# it blitzes (FTN charting, free on nflverse). Coverage (man/zone, Cover 0-6 shells) and route names come from nflverse
# pbp_participation, which is only published for finished seasons, so they use the newest season that has it (2025 for
# now) and the page says which. Writes board/site/spray/nfl_def.json and adds 'm' splits to each player entry.
FTN = 'https://github.com/nflverse/nflverse-data/releases/download/ftn_charting/ftn_charting_{}.csv'
PART = 'https://github.com/nflverse/nflverse-data/releases/download/pbp_participation/pbp_participation_{}.parquet'
PBP = 'https://github.com/nflverse/nflverse-data/releases/download/pbp/play_by_play_{}.csv.gz'


def _bucket(a):
    return 0 if a < 0 else 1 if a < 10 else 2 if a < 20 else 3


def _tcy(g, c='complete_pass', y='receiving_yards'):
    return [int(len(g)), int(g[c].fillna(0).sum()), int(g[y].fillna(0).sum())]


def nfl_matchup(df, season, by, team_of):
    pas = df[(df.play_type == 'pass') & df.pass_location.notna() & df.air_yards.notna()].copy()
    pas['lane'] = pas.pass_location.map(LANE); pas['bk'] = pas.air_yards.map(_bucket)
    D = {}
    lg = pas.groupby(['lane', 'bk']).apply(lambda g: _tcy(g)).to_dict()
    D['_lg'] = {'cell': [[int(l), int(b)] + v for (l, b), v in lg.items()]}
    for t, g in pas.groupby('defteam'):
        D[t] = {'cell': [[int(l), int(b)] + _tcy(x) for (l, b), x in g.groupby(['lane', 'bk'])], 'tg': int(len(g))}
    # blitz (this season, FTN)
    try:
        f = pd.read_csv(io.BytesIO(_get(FTN.format(season), 180)), usecols=['nflverse_game_id', 'nflverse_play_id', 'n_blitzers', 'n_pass_rushers'])
        f = f.rename(columns={'nflverse_game_id': 'game_id', 'nflverse_play_id': 'play_id'})
        f['blitz'] = (f.n_blitzers.clip(0, 8) > 0)
        m = df[df.play_type == 'pass'].merge(f, on=['game_id', 'play_id'])
        m = m[m.n_pass_rushers.between(1, 9)]
        D['_lg'].update(bz=round(float(m.blitz.mean()), 3), rush=round(float(m.n_pass_rushers.mean()), 2))
        for t, g in m.groupby('defteam'):
            D.setdefault(t, {}).update(bz=round(float(g.blitz.mean()), 3), rush=round(float(g.n_pass_rushers.mean()), 2), db=int(len(g)))
        for role, col in (('rec', 'receiver_player_id'), ('qb', 'passer_player_id')):
            for pid, g in m[m[col].notna() & m.pass_location.notna()].groupby(col):
                tm = team_of.get(pid)
                if tm is None or pid not in by.get(tm, {}): continue
                by[tm][pid].setdefault('m' if role == 'rec' else 'q', {})['bz'] = [_tcy(g[g.blitz]), _tcy(g[~g.blitz])]
    except Exception as e:   # noqa: BLE001
        print(f'nfl matchup: no FTN blitz data ({type(e).__name__}: {e})')
    # coverage and routes: newest season with participation data
    for cs in (season, season - 1):
        try:
            part = pd.read_parquet(io.BytesIO(_get(PART.format(cs), 240)), columns=['nflverse_game_id', 'play_id', 'route', 'defense_man_zone_type', 'defense_coverage_type'])
        except Exception:
            continue
        part = part.rename(columns={'nflverse_game_id': 'game_id'})
        pb = df if cs == season else pd.read_csv(io.BytesIO(_get(PBP.format(cs), 240)), compression='gzip', low_memory=False,
                                                usecols=['game_id', 'play_id', 'season_type', 'play_type', 'two_point_attempt', 'defteam', 'passer_player_id',
                                                         'receiver_player_id', 'complete_pass', 'receiving_yards', 'pass_location', 'air_yards'])
        pb = pb[(pb.season_type == 'REG') & (pb.play_type == 'pass') & (pb.two_point_attempt != 1)]
        m = pb.merge(part, on=['game_id', 'play_id'])
        m['mz'] = m.defense_man_zone_type.map({'MAN_COVERAGE': 'MAN', 'ZONE_COVERAGE': 'ZONE'})
        m['cv'] = m.defense_coverage_type.where(m.defense_coverage_type.isin(['COVER_0', 'COVER_1', 'COVER_2', 'COVER_3', 'COVER_4', 'COVER_6', 'COVER_9', '2_MAN']))
        c = m[m.mz.notna()]
        D['_lg'].update(cs=int(cs), mz=c.mz.value_counts(normalize=True).round(3).to_dict(), cov=m.cv.value_counts(normalize=True).round(3).to_dict())
        for t, g in c.groupby('defteam'):
            D.setdefault(t, {}).update(cs=int(cs), mz=g.mz.value_counts(normalize=True).round(3).to_dict(),
                                       cov=g.cv.value_counts(normalize=True).round(3).to_dict(), cn=int(len(g)))
        # route: the targeted receiver's route on that play
        c = c.copy(); c['route'] = c.route.where(c.route.fillna('').str.strip() != '')
        for role, col in (('rec', 'receiver_player_id'), ('qb', 'passer_player_id')):
            for pid, g in c[c[col].notna()].groupby(col):
                tm = team_of.get(pid)
                if tm is None or pid not in by.get(tm, {}): continue
                o = by[tm][pid].setdefault('m' if role == 'rec' else 'q', {})   # as a target (m) or as the passer (q)
                o['cs'] = int(cs)
                o['mz'] = {k: _tcy(x) for k, x in g.groupby('mz')}
                o['cv'] = {k: _tcy(x) for k, x in g[g.cv.notna()].groupby('cv')}
                if role == 'rec':
                    o['rt'] = {k: [_tcy(x[x.mz == 'MAN']), _tcy(x[x.mz == 'ZONE'])] for k, x in g[g.route.notna()].groupby('route')}
        break
    path = os.path.join(OUT, 'nfl_def.json'); os.makedirs(OUT, exist_ok=True)
    with open(path, 'w') as fh:
        json.dump(D, fh, separators=(',', ':'))
    print(f'nfl matchup: {len(D) - 1} defenses, coverage season {D["_lg"].get("cs")}')


def _nfl_season():
    import datetime as dt
    t = dt.date.today()
    return t.year if t.month >= 3 else t.year - 1


def build(sports=('nfl', 'nba', 'nhl')):
    """Called at the end of each board script; a failure here never stops a board from building."""
    for s in sports:
        try:
            {'nfl': nfl, 'nba': nba, 'nhl': nhl}[s]()
        except Exception as e:   # noqa: BLE001
            print(f'spray {s}: skipped ({type(e).__name__}: {e})')


if __name__ == '__main__':
    build(tuple(sys.argv[1:]) or ('nfl', 'nba', 'nhl'))
