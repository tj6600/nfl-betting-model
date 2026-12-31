"""Log NFL odds snapshots from The Odds API (https://the-odds-api.com).

Needs the environment variable ODDS_API_KEY. One snapshot of US books for moneylines, spreads and
totals costs 3 credits; the free plan has 500 a month.

Each snapshot is saved to odds_log/snapshots/<UTC time>.csv with one row per book, game, market and side,
plus a consensus row (book = "consensus": the median line across books).
"""
import os, json, datetime as dt, urllib.request, urllib.parse
import numpy as np, pandas as pd

API = 'https://api.the-odds-api.com/v4/sports/americanfootball_nfl/odds'
ROOT = os.path.join(os.path.dirname(__file__), '..')
SNAP_DIR = os.path.join(ROOT, 'odds_log', 'snapshots')
TEAMS = {'Arizona Cardinals': 'ARI', 'Atlanta Falcons': 'ATL', 'Baltimore Ravens': 'BAL', 'Buffalo Bills': 'BUF',
         'Carolina Panthers': 'CAR', 'Chicago Bears': 'CHI', 'Cincinnati Bengals': 'CIN', 'Cleveland Browns': 'CLE',
         'Dallas Cowboys': 'DAL', 'Denver Broncos': 'DEN', 'Detroit Lions': 'DET', 'Green Bay Packers': 'GB',
         'Houston Texans': 'HOU', 'Indianapolis Colts': 'IND', 'Jacksonville Jaguars': 'JAX', 'Kansas City Chiefs': 'KC',
         'Las Vegas Raiders': 'LV', 'Los Angeles Chargers': 'LAC', 'Los Angeles Rams': 'LA', 'Miami Dolphins': 'MIA',
         'Minnesota Vikings': 'MIN', 'New England Patriots': 'NE', 'New Orleans Saints': 'NO', 'New York Giants': 'NYG',
         'New York Jets': 'NYJ', 'Philadelphia Eagles': 'PHI', 'Pittsburgh Steelers': 'PIT', 'San Francisco 49ers': 'SF',
         'Seattle Seahawks': 'SEA', 'Tampa Bay Buccaneers': 'TB', 'Tennessee Titans': 'TEN', 'Washington Commanders': 'WAS'}


def fetch(api_key=None):
    key = api_key or os.environ.get('ODDS_API_KEY')
    if not key:
        raise SystemExit('ODDS_API_KEY is not set. Add it to the cloud environment as an environment variable.')
    q = urllib.parse.urlencode({'apiKey': key, 'regions': 'us', 'markets': 'h2h,spreads,totals',
                                'oddsFormat': 'american', 'dateFormat': 'iso', 'includeSids': 'true', 'includeLinks': 'true'})
    with urllib.request.urlopen(f'{API}?{q}', timeout=60) as r:
        remaining = r.headers.get('x-requests-remaining')
        events = json.loads(r.read())
    return events, remaining


def to_rows(events, taken_at):
    rows = []
    for ev in events:
        home, away = TEAMS.get(ev['home_team']), TEAMS.get(ev['away_team'])
        if not home or not away:
            continue
        for bk in ev.get('bookmakers', []):
            for mk in bk.get('markets', []):
                for oc in mk.get('outcomes', []):
                    side = TEAMS.get(oc['name'], oc['name'])  # team abbreviation, or Over/Under
                    rows.append({'taken_at': taken_at, 'event_id': ev['id'], 'kickoff': ev['commence_time'],
                                 'home_team': home, 'away_team': away, 'book': bk['key'],
                                 'market': {'h2h': 'moneyline', 'spreads': 'spread', 'totals': 'total'}[mk['key']],
                                 'side': side, 'point': oc.get('point'), 'price': oc.get('price'), 'sid': oc.get('sid'),
                                 'link': oc.get('link') if bk['key'] in ('fanatics', 'fanduel') else None})
    df = pd.DataFrame(rows)
    if len(df):
        cons = (df.groupby(['taken_at', 'event_id', 'kickoff', 'home_team', 'away_team', 'market', 'side'], dropna=False)
                  .agg(point=('point', 'median'), price=('price', 'median')).reset_index().assign(book='consensus'))
        df = pd.concat([df, cons], ignore_index=True)
    return df


def snapshot():
    taken_at = dt.datetime.now(dt.timezone.utc).strftime('%Y-%m-%dT%H%MZ')
    events, remaining = fetch()
    df = to_rows(events, taken_at)
    os.makedirs(SNAP_DIR, exist_ok=True)
    path = os.path.join(SNAP_DIR, f'{taken_at}.csv')
    df.to_csv(path, index=False)
    print(f'saved {len(df)} rows for {df.event_id.nunique() if len(df) else 0} games to {path}; credits left: {remaining}')
    return path


def all_snapshots():
    files = sorted(f for f in os.listdir(SNAP_DIR) if f.endswith('.csv')) if os.path.isdir(SNAP_DIR) else []
    return pd.concat([pd.read_csv(os.path.join(SNAP_DIR, f)) for f in files], ignore_index=True) if files else pd.DataFrame()


def consensus_spread(snaps):
    """Home spread in nflverse convention (positive = home favored) per game and snapshot."""
    s = snaps[(snaps.book == 'consensus') & (snaps.market == 'spread') & (snaps.side == snaps.home_team)]
    return s.assign(spread_line=-s.point)[['taken_at', 'kickoff', 'home_team', 'away_team', 'spread_line']]


def events():
    """Upcoming NFL events (free: the /events endpoint costs no credits)."""
    key = os.environ.get('ODDS_API_KEY')
    if not key:
        raise SystemExit('ODDS_API_KEY is not set.')
    base = API.rsplit('/odds', 1)[0]
    with urllib.request.urlopen(f'{base}/events?apiKey={key}', timeout=60) as r:
        return json.loads(r.read())


def props_snapshot(days=8, markets='player_anytime_td', prefix='anytime_td', only=None, reuse=True):
    """Player prop odds for every game in the next `days` days (1 credit per market per game) -> odds_log/props/.

    only: a set of event ids to pull instead (an off-schedule game, Thomas 2026-11-25). The new file is the newest
    earlier pull of the same markets with those games replaced, so the board, which reads the newest file, keeps the
    other games' props.

    reuse=False: always ask the API (the props watcher's alt-line refill, whose point is that the saved pull lacks them)."""
    key = os.environ.get('ODDS_API_KEY')
    if not key:
        raise SystemExit('ODDS_API_KEY is not set.')
    base = API.rsplit('/odds', 1)[0]
    evs = events()
    now = dt.datetime.now(dt.timezone.utc)
    if only is not None:
        soon = [e for e in evs if e['id'] in only]
    else:
        soon = [e for e in evs if dt.datetime.fromisoformat(e['commence_time'].replace('Z', '+00:00')) < now + dt.timedelta(days=days)]
    out, remaining = [], None
    from livecache import saved   # a Refresh odds pull from the last hour is reused, not pulled again (Thomas, 2026-12-01)
    d = os.path.join(os.path.dirname(SNAP_DIR), 'props')
    fresh = watched(WATCH_REUSE_HOURS) if reuse else set()
    last = {}
    if fresh:
        import glob
        prev = sorted(glob.glob(os.path.join(d, f'{prefix}_*.json')))
        last = {e['id']: e for e in (json.load(open(prev[-1])) if prev else []) if e['id'] in fresh and e.get('bookmakers')}
    for e in soon:
        if e['id'] in last:   # the props watcher pulled this game a few hours ago (Thomas, 2026-12-09): 0 credits
            print(f"  reused the props watcher's pull for {e['away_team']} @ {e['home_team']} ({markets}): 0 credits")
            out.append(last[e['id']]); continue
        got = saved('nfl', e['id'], markets) if reuse else None
        if got:
            out.append(got); continue
        # includeSids + includeLinks: each outcome's sportsbook id and betslip link (both free), so the board can open a
        # Fanatics or DraftKings betslip with the legs loaded (books.py)
        q = urllib.parse.urlencode({'apiKey': key, 'regions': 'us', 'markets': markets, 'oddsFormat': 'american',
                                    'includeSids': 'true', 'includeLinks': 'true'})
        with urllib.request.urlopen(f"{base}/events/{e['id']}/odds?{q}", timeout=60) as r:
            remaining = r.headers.get('x-requests-remaining'); out.append(json.loads(r.read()))
    os.makedirs(d, exist_ok=True)
    if only is not None:
        import glob
        prev = sorted(glob.glob(os.path.join(d, f'{prefix}_*.json')))
        got = {e['id'] for e in out}
        keep = [e for e in (json.load(open(prev[-1])) if prev else []) if e['id'] not in got
                and dt.datetime.fromisoformat(e['commence_time'].replace('Z', '+00:00')) > now - dt.timedelta(days=2)]
        out = keep + out
    path = os.path.join(d, f"{prefix}_{now.strftime('%Y-%m-%dT%H%MZ')}.json")
    json.dump(out, open(path, 'w'))
    print(f'saved {markets} odds for {len(out)} games to {path}; API credits left: {remaining}')
    return path


# every props pull the board uses: (CLI option, markets, file prefix); about 1 credit per market per game
PULLS = [('props', 'player_anytime_td', 'anytime_td'),
         ('yards', 'player_rush_yds,player_reception_yds,player_pass_yds', 'yards'),
         ('recs', 'player_receptions', 'recs'),
         ('altpass', 'player_pass_yds_alternate', 'altpass'),
         ('alt', 'player_rush_yds_alternate,player_reception_yds_alternate', 'altyards'),
         ('altrecs', 'player_receptions_alternate', 'altrecs')]


# Props watcher (scripts/nfl_props_watch.py, Thomas 2026-12-09) pulls each game's props as soon as Fanatics posts them.
# A game it pulled within these hours is not paid for again: the Saturday refresh copies it from the newest file, and the
# 8:41 AM off-schedule run skips it.
WATCH_REUSE_HOURS = 6
WATCH_SKIP_TODAY_HOURS = 12


def watched(hours):
    """Event ids the props watcher pulled within `hours` hours (odds_log/alerts/props_posted.json)."""
    try:
        s = json.load(open(os.path.join(ROOT, 'odds_log', 'alerts', 'props_posted.json')))
    except Exception:
        return set()
    cut = dt.datetime.now(dt.timezone.utc) - dt.timedelta(hours=hours)
    return {k for k, v in s.get('games', {}).items()
            if v.get('pulled') and dt.datetime.fromisoformat(v['pulled'].replace('Z', '+00:00')) > cut}


def off_schedule(day=None):
    """Today's games (Eastern date) that the Monday opener and Saturday refresh pulls don't price fresh: any game
    kicking off Tuesday to Saturday (Thanksgiving, Thursday night, Friday, Saturday games, a moved game)."""
    from zoneinfo import ZoneInfo
    et = ZoneInfo('America/New_York')
    day = day or dt.datetime.now(et).date()
    out, skip = [], watched(WATCH_SKIP_TODAY_HOURS)
    for e in events():
        t = dt.datetime.fromisoformat(e['commence_time'].replace('Z', '+00:00')).astimezone(et)
        if t.date() == day and t.weekday() in (1, 2, 3, 4, 5) and t > dt.datetime.now(et):
            if e['id'] in skip:
                print(f"skipped {e['away_team']} @ {e['home_team']}: the props watcher pulled it in the last {WATCH_SKIP_TODAY_HOURS} hours")
                continue
            out.append(e)
    return out


# Alt receiving/rushing yards and alt receptions: the ladder and Most likely slips' main source of legs. Books often post
# them a day or more after a game's main lines (Thursday BAL @ CIN, 2026-12-29), so the props watcher goes back for them.
ALT_PULLS = [p for p in PULLS if p[2] in ('altyards', 'altrecs')]   # 3 markets, about 3 credits a game


def pull_alts(evs):
    """Only the alt yards + alt receptions markets for these games (about 3 credits a game), merged into the newest pulls."""
    ids = {e['id'] for e in evs}
    for _, markets, prefix in ALT_PULLS:
        props_snapshot(markets=markets, prefix=prefix, only=ids, reuse=False)


def pull_games(evs):
    """Every props market for these games only (about 9 credits a game), merged into the newest pulls."""
    ids = {e['id'] for e in evs}
    for _, markets, prefix in PULLS:
        props_snapshot(markets=markets, prefix=prefix, only=ids)


if __name__ == '__main__':
    import sys
    if 'today' in sys.argv[1:]:   # off-schedule games today: no games, no credits (the /events check is free)
        evs = off_schedule()
        print('off-schedule games today:', ', '.join(f"{e['away_team']} @ {e['home_team']} {e['commence_time']}" for e in evs) or 'none')
        if evs: pull_games(evs)
        else: sys.exit(3)   # tells the scheduled run there's nothing to rebuild
    elif 'props' in sys.argv[1:]:
        props_snapshot()
    elif 'alt' in sys.argv[1:]:
        props_snapshot(markets='player_rush_yds_alternate,player_reception_yds_alternate', prefix='altyards')
    elif 'altpass' in sys.argv[1:]:
        props_snapshot(markets='player_pass_yds_alternate', prefix='altpass')   # ~1 credit per game
    elif 'altrecs' in sys.argv[1:]:
        props_snapshot(markets='player_receptions_alternate', prefix='altrecs')   # ~1 credit per game
    elif 'recs' in sys.argv[1:]:
        props_snapshot(markets='player_receptions', prefix='recs')   # ~1 credit per game
    elif 'yards' in sys.argv[1:]:
        props_snapshot(markets='player_rush_yds,player_reception_yds,player_pass_yds', prefix='yards')
    else:
        snapshot()
