"""Opening-lines alerts for NBA and NHL (Thomas, 2026-12-07): tell phones that ticked "Opening lines" for a sport when the
books first post lines for a day's games, so they can bet before the lines move.

Reads ESPN's free scoreboard (no Odds API credits) for today and the next two days (ET). Once most of a day's games
(60%+, not started) show a line, it sends one alert for that day and remembers it in odds_log/alerts/lines_open.json,
so each day is announced once. The first run with no saved file only records what is already open.
NFL opening lines are announced by the Monday opener run instead (scripts/push_alert.py, "Odds log: ... opener").

    python scripts/lines_open.py [--dry]      # exit 0 always; prints "SENT <sport> <date>" for each alert
"""
import argparse, datetime as dt, json, math, os, subprocess, sys, urllib.request
from zoneinfo import ZoneInfo

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
STATE = os.path.join(ROOT, 'odds_log', 'alerts', 'lines_open.json')
ET = ZoneInfo('America/New_York')
SPORTS = {'nba': ('basketball/nba', 'NBA', 'model picks post about 2:47 PM'),
          'nhl': ('hockey/nhl', 'NHL', 'model picks post about 4:13 PM')}
SHARE = 0.6


def board(path, day):
    url = f'https://site.api.espn.com/apis/site/v2/sports/{path}/scoreboard?dates={day:%Y%m%d}'
    req = urllib.request.Request(url, headers={'User-Agent': 'Mozilla/5.0 (betting-model)'})
    j = json.load(urllib.request.urlopen(req, timeout=20))
    games = []
    for e in j.get('events', []):
        c = (e.get('competitions') or [{}])[0]
        if (e.get('status', {}).get('type', {}).get('state') or 'pre') != 'pre': continue
        games.append({'name': e.get('shortName', ''), 'line': bool(c.get('odds'))})
    return games


def day_word(d, today):
    return 'today' if d == today else 'tomorrow' if d == today + dt.timedelta(days=1) else d.strftime('%A')


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    ap.add_argument('--dry', action='store_true', help='print what would be sent; save nothing')
    a = ap.parse_args(argv)
    try:
        with open(STATE) as f: state = json.load(f)
        seed = False
    except Exception:
        state, seed = {}, True
    today = dt.datetime.now(ET).date()
    changed = False
    for sp, (path, name, when) in SPORTS.items():
        done = state.setdefault(sp, {})
        for k in [k for k in done if k < (today - dt.timedelta(days=7)).isoformat()]: done.pop(k); changed = True
        for i in range(3):
            d = today + dt.timedelta(days=i)
            if d.isoformat() in done: continue
            try: games = board(path, d)
            except Exception as e: print(f'lines_open: {name} {d} ESPN failed ({e})'); continue
            n, priced = len(games), sum(g['line'] for g in games)
            if not n or priced < max(1, math.ceil(SHARE * n)): continue
            done[d.isoformat()] = dt.datetime.now(dt.timezone.utc).strftime('%Y-%m-%dT%H:%MZ'); changed = True
            if seed:
                print(f'lines_open: first run, {name} {d} already open (recorded, no alert)'); continue
            word = day_word(d, today)
            title = f'betting-model: {name} lines are open'
            body = f"Lines are up for {priced} {name} game{'s' if priced != 1 else ''} {word}. Get your legs in before they move; {when}" + (' that day.' if i else '.')
            print(f'SENT {sp} {d}: {body}')
            if not a.dry:
                subprocess.run([sys.executable, os.path.join(ROOT, 'scripts', 'push_alert.py'), sp, body, '--title', title,
                                '--kind', 'open', '--tag', f'{sp}-open', '--delay', '0'])
    if changed and not a.dry:
        os.makedirs(os.path.dirname(STATE), exist_ok=True)
        with open(STATE, 'w') as f: json.dump(state, f, indent=1, sort_keys=True); f.write('\n')
    return 0


if __name__ == '__main__':
    sys.exit(main())
