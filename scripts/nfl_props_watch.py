"""NFL props watcher (Thomas, 2026-12-09): pull a game's player props as soon as Fanatics posts them, and tell the phones.

"Is there a way to know when legs come out for every game so you can pull the props as early as possible?" Books post
Sunday player props during the week (DraftKings often Tuesday/Wednesday, Fanatics later), after the Monday opener pull.
This runs from GitHub Actions (.github/workflows/nfl-props-watch.yml) every 2 hours and:

  1. lists the coming week's NFL games (free /events call);
  2. skips games whose newest saved props (odds_log/props/yards_*.json) already have Fanatics yards lines;
  3. asks The Odds API for one market (Fanatics receiving yards) for each other game. While Fanatics hasn't posted, the
     answer is empty and costs 0 credits (tested 2026-12-09: x-requests-last 0). Once it has, it costs 1 credit;
  4. pulls every props market for just the newly posted games (nflmodel.odds.pull_games, about 9 credits a game), and the
     workflow rebuilds the board and alerts phones that ticked "Props posted" on the bell page;
  5. goes back for alt lines (Thomas, 2026-12-29): a game already on the board whose newest saved alt receiving yards
     have no Fanatics lines (books post alts later than main lines; Thursday BAL @ CIN had none from Monday's pull, so
     the ladder couldn't use it) gets a free Fanatics alt-yards probe each run. Once posted (1 credit), only the alt
     yards + alt receptions markets are pulled for it (nflmodel.odds.pull_alts, about 3 credits) and the board rebuilt.

Budget (Thomas approved ~100-200 credits a week for this, 2026-12-09): about 10 credits per game, once a week. Hard stops:
WEEKLY_CAP credits a week (Mon-Sun, ET), and nothing is pulled if the account is under MIN_LEFT credits.
Never runs Monday before 6 PM ET: the Monday opener run prices the week then.

    python scripts/nfl_props_watch.py check   # exit 0: games newly posted (saved as pending); exit 3: none
    python scripts/nfl_props_watch.py pull    # pull every props market for the pending games; prints the games label
    python scripts/nfl_props_watch.py status  # what the watcher knows (no API calls)

State: odds_log/alerts/props_posted.json  {"games": {event id: {...}}, "spent": {week: credits}}. The 8:41 AM off-schedule
run and the Saturday refresh read it (nflmodel/odds.py) so a game pulled here isn't paid for again within a few hours.
"""
import datetime as dt, json, os, sys, urllib.parse, urllib.request
from zoneinfo import ZoneInfo

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
STATE = os.path.join(ROOT, 'odds_log', 'alerts', 'props_posted.json')
PROPS = os.path.join(ROOT, 'odds_log', 'props')
API = 'https://api.the-odds-api.com/v4/sports/americanfootball_nfl'
ET = ZoneInfo('America/New_York')
BOOK = 'fanatics'                   # Thomas's book (fanatics-switch); the probe asks for this book only, so "not yet" is free
PROBE = 'player_reception_yds'      # Fanatics posts anytime TDs early; yards lines come with the full prop menu
DAYS = 8                            # games kicking off within this many days
WEEKLY_CAP = int(os.environ.get('PROPS_WATCH_WEEKLY_CAP', '200'))
MIN_LEFT = int(os.environ.get('PROPS_WATCH_MIN_LEFT', '1500'))
PER_GAME = 9                        # nflmodel.odds.PULLS: 9 markets, 1 credit each per game
ALT_PROBE = 'player_reception_yds_alternate'
ALT_PER_GAME = 3                    # nflmodel.odds.ALT_PULLS: alt rush + rec yds, alt receptions
ABBR = {}


def now(): return dt.datetime.now(dt.timezone.utc)
def iso(t): return t.strftime('%Y-%m-%dT%H:%MZ')
def parse(s): return dt.datetime.fromisoformat(s.replace('Z', '+00:00'))
def week_key(t=None):   # Monday (ET) of the week, so the cap resets with the Monday opener
    d = (t or now()).astimezone(ET).date(); return (d - dt.timedelta(days=d.weekday())).isoformat()


def load():
    try:
        with open(STATE) as f: s = json.load(f)
    except Exception:
        s = {}
    s.setdefault('games', {}); s.setdefault('spent', {})
    return s


def save(s):
    cut = now() - dt.timedelta(days=10)
    s['games'] = {k: v for k, v in s['games'].items() if parse(v['kickoff']) > cut}
    s['spent'] = {k: v for k, v in s['spent'].items() if k >= week_key(cut)}
    os.makedirs(os.path.dirname(STATE), exist_ok=True)
    with open(STATE, 'w') as f: json.dump(s, f, indent=1, sort_keys=True); f.write('\n')


def get(path, **q):
    key = os.environ.get('ODDS_API_KEY')
    if not key: raise SystemExit('ODDS_API_KEY is not set (GitHub: Settings, Secrets and variables, Actions).')
    url = f'{API}{path}?' + urllib.parse.urlencode({'apiKey': key, **q})
    with urllib.request.urlopen(urllib.request.Request(url, headers={'User-Agent': 'betting-model props watch'}), timeout=60) as r:
        return json.loads(r.read()), int(r.headers.get('x-requests-last') or 0), r.headers.get('x-requests-remaining')


def short(e):
    try:
        sys.path.insert(0, ROOT)
        from nflmodel.odds import TEAMS
    except Exception:
        TEAMS = {}
    return f"{TEAMS.get(e['away_team'], e['away_team'])} @ {TEAMS.get(e['home_team'], e['home_team'])}"


def on_board():
    """Event ids whose newest saved yards props already have the book's lines (free: reads the repo)."""
    import glob
    fs = sorted(glob.glob(os.path.join(PROPS, 'yards_*.json')))
    if not fs: return set()
    try: evs = json.load(open(fs[-1]))
    except Exception: return set()
    return {e['id'] for e in evs if any(b.get('key') == BOOK and b.get('markets') for b in e.get('bookmakers', []))}


def alts_on_board():
    """Event ids whose newest saved alt yards (odds_log/props/altyards_*.json) have the book's lines (free: reads the repo)."""
    import glob
    fs = sorted(glob.glob(os.path.join(PROPS, 'altyards_*.json')))
    if not fs: return set()
    try: evs = json.load(open(fs[-1]))
    except Exception: return set()
    return {e['id'] for e in evs if any(b.get('key') == BOOK and b.get('markets') for b in e.get('bookmakers', []))}


def check():
    t = now(); et = t.astimezone(ET)
    if et.weekday() == 0 and et.hour < 18:
        print('props watch: Monday before 6 PM ET, the opener run prices the week; nothing checked.'); return 3
    s = load()
    evs, _, _ = get('/events')
    soon = [e for e in evs if t + dt.timedelta(minutes=15) < parse(e['commence_time']) < t + dt.timedelta(days=DAYS)]
    have = on_board()
    wk = week_key(t)
    new, left, probed = [], None, 0
    for e in sorted(soon, key=lambda e: e['commence_time']):
        g = s['games'].get(e['id'])
        if g and g.get('status') in ('pulled', 'board', 'pending'): continue
        if e['id'] in have:
            s['games'][e['id']] = {'game': short(e), 'kickoff': e['commence_time'], 'status': 'board', 'seen': iso(t)}
            continue
        if s['spent'].get(wk, 0) + 1 + PER_GAME > WEEKLY_CAP:
            print(f'props watch: weekly cap reached ({s["spent"].get(wk, 0)} of {WEEKLY_CAP} credits); the scheduled runs will price the rest.'); break
        try:
            d, used, left = get(f"/events/{e['id']}/odds", bookmakers=BOOK, markets=PROBE, oddsFormat='american')
        except Exception as x:
            print(f'props watch: {short(e)} check failed ({x})'); continue
        probed += 1
        if used: s['spent'][wk] = s['spent'].get(wk, 0) + used
        if any(b.get('markets') for b in d.get('bookmakers', [])):
            s['games'][e['id']] = {'game': short(e), 'kickoff': e['commence_time'], 'status': 'pending', 'posted': iso(t)}
            new.append(e)
    # games on the board without alt lines yet (step 5): probe again each run; "not yet" is free
    alts, have_alts = [], alts_on_board()
    for e in sorted(soon, key=lambda e: e['commence_time']):
        g = s['games'].get(e['id'])
        if not g or g.get('status') not in ('pulled', 'board') or e['id'] in have_alts or g.get('alts') in ('pending', 'pulled'):
            continue
        if s['spent'].get(wk, 0) + 1 + ALT_PER_GAME > WEEKLY_CAP: break
        try:
            d, used, left = get(f"/events/{e['id']}/odds", bookmakers=BOOK, markets=ALT_PROBE, oddsFormat='american')
        except Exception as x:
            print(f'props watch: {short(e)} alt-line check failed ({x})'); continue
        probed += 1
        if used: s['spent'][wk] = s['spent'].get(wk, 0) + used
        if any(b.get('markets') for b in d.get('bookmakers', [])):
            g.update(alts='pending', alts_posted=iso(t)); alts.append(e)
    if left is not None and int(left) < MIN_LEFT and alts:
        for e in alts: s['games'][e['id']]['alts'] = 'skipped-low-credits'
        alts = []
    if left is not None and int(left) < MIN_LEFT and new:
        print(f'props watch: only {left} credits left (floor {MIN_LEFT}); not pulling. Scheduled runs keep theirs.')
        for e in new: s['games'][e['id']]['status'] = 'skipped-low-credits'
        new = []
    save(s)
    print(f"props watch: {len(soon)} games this week, {len(have & {e['id'] for e in soon})} already on the board, "
          f"{probed} checked, {len(new)} newly posted{': ' + ', '.join(short(e) for e in new) if new else ''}, "
          f"{len(alts)} with new alt lines{': ' + ', '.join(short(e) for e in alts) if alts else ''}. "
          f"Credits this week {s['spent'].get(wk, 0)} of {WEEKLY_CAP}" + (f', {left} left.' if left else '.'))
    return 0 if pending(s) or alts_pending(s) else 3   # a pull that failed last time is retried too


def pending(s):
    return [k for k, v in s['games'].items() if v.get('status') == 'pending']


def alts_pending(s):
    return [k for k, v in s['games'].items() if v.get('alts') == 'pending' and v.get('status') != 'pending']


def pull():
    s = load(); ids, aids = pending(s), alts_pending(s)
    if not ids and not aids: print('props watch: nothing pending'); return 3
    sys.path.insert(0, ROOT)
    from nflmodel import odds as O
    listed = O.events()
    evs = [e for e in listed if e['id'] in ids]
    aevs = [e for e in listed if e['id'] in aids]
    if not evs and not aevs: print('props watch: pending games no longer listed'); return 3
    if evs: O.pull_games(evs)
    if aevs: O.pull_alts(aevs)
    t = now(); wk = week_key(t)
    for e in evs:
        s['games'][e['id']].update(status='pulled', pulled=iso(t))
        s['spent'][wk] = s['spent'].get(wk, 0) + PER_GAME
    for e in aevs:
        s['games'][e['id']].update(alts='pulled', alts_pulled=iso(t))
        s['spent'][wk] = s['spent'].get(wk, 0) + ALT_PER_GAME
    for k in ids:
        if s['games'][k]['status'] == 'pending': s['games'][k]['status'] = 'gone'
    for k in aids:
        if s['games'][k].get('alts') == 'pending': s['games'][k]['alts'] = 'gone'
    save(s)
    names = [s['games'][e['id']]['game'] for e in evs] + [s['games'][e['id']]['game'] + ' alt lines' for e in aevs]
    label = ', '.join(names)
    brief = label if len(names) <= 3 else f"{', '.join(names[:3])} and {len(names) - 3} more"
    # third line: 1 = only alt lines were added (no "Props posted" phone alert for those)
    with open(os.path.join(ROOT, 'odds_log', 'alerts', '.props_label'), 'w') as f:
        f.write(label + '\n' + brief + '\n' + ('1' if not evs else '0') + '\n')
    print(f'props watch: pulled {label}')
    return 0


def recent(hours):
    """Event ids this watcher pulled in the last `hours` hours (nflmodel/odds.py reuses those instead of paying again)."""
    s = load(); cut = now() - dt.timedelta(hours=hours)
    return {k for k, v in s['games'].items() if v.get('pulled') and parse(v['pulled']) > cut}


def status():
    s = load()
    for k, v in sorted(s['games'].items(), key=lambda kv: kv[1]['kickoff']):
        print(f"{v['kickoff']}  {v['game']:<12} {v['status']:<8} {v.get('posted') or v.get('seen') or ''}"
              + (f"  alts {v['alts']}" if v.get('alts') else ''))
    print('credits by week:', s['spent'])
    return 0


if __name__ == '__main__':
    cmd = (sys.argv[1:] or ['status'])[0]
    sys.exit({'check': check, 'pull': pull, 'status': status}[cmd]())
