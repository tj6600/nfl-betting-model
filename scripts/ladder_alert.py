"""Phone alerts for the Ladder (Thomas, 2026-12-07): compare the ladder state before and after a run and tell each
phone that ticked that league's Ladder on the bell page (alerts.html) what changed:
  - a rung won (balance, $10 cash-out) or lost (ladder busted, a new $10 ladder starts),
  - the next rung is set (real lines, not a projection): legs, book, price, payout, start time.

    python scripts/ladder_alert.py BEFORE.json [AFTER.json] [--delay 90] [--dry]

AFTER defaults to odds_log/ladder/ladders.json. BEFORE is the same file from the commit the run started on
(git show <sha>:odds_log/ladder/ladders.json > BEFORE.json). A missing or unreadable BEFORE sends nothing.
Free: no Odds API credits. One alert per league that changed, sent by scripts/push_alert.py.
"""
import argparse, datetime as dt, json, os, subprocess, sys
from zoneinfo import ZoneInfo

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SETTLED = ('won', 'lost', 'push')
ET = ZoneInfo('America/New_York')


def leagues(S):
    S = S or {}
    if 'leagues' in S: return {lg: v.get('ladders', []) for lg, v in S['leagues'].items()}
    return {'NFL': S.get('ladders', [])}


def money(x): return f'${x:,.2f}'


def odds(p): return f'+{p}' if p > 0 else str(p)


def when(iso):
    try: t = dt.datetime.fromisoformat(iso.replace('Z', '+00:00')).astimezone(ET)
    except Exception: return ''
    now = dt.datetime.now(ET)
    day = 'today' if t.date() == now.date() else 'tomorrow' if t.date() == now.date() + dt.timedelta(days=1) else t.strftime('%a')
    return f"{day} {t.strftime('%I:%M %p').lstrip('0')} ET"


def rung_set(R):
    legs = ' + '.join(L['label'] for L in R['legs'])
    price = R['legs'][0].get('price') if len(R['legs']) == 1 else None
    pr = f' {odds(price)}' if price is not None else ''
    start = when(min(L['start'] for L in R['legs']))
    return (f"Rung {R['n']}: {legs} ({R.get('book', '')}{pr}). {money(R['stake'])} pays {money(R['stake'] * R['ret'])}"
            + (f', starts {start}.' if start else '.'))


def events(before, after):
    """{league: (title, body)} for what changed between two ladder states."""
    out = {}
    B = leagues(before)
    for lg, lads in leagues(after).items():
        old = {l['id']: {r['n']: r for r in l['rungs']} for l in B.get(lg, [])}
        lines, title = [], None
        for lad in lads:
            prev = old.get(lad['id'], {})
            for R in lad['rungs']:
                P = prev.get(R['n'])
                if R['status'] in SETTLED and (not P or P['status'] not in SETTLED):
                    if R['status'] == 'won':
                        title = title or f'{lg} Ladder: rung {R["n"]} won'
                        cash = f" {money(R['cash_out'])} cashed out." if R.get('cash_out') else ''
                        top = ' All 10 rungs won!' if lad['status'] == 'topped' else ''
                        lines.append(f"Rung {R['n']} won. Balance {money(lad['balance'])}.{cash}{top}")
                    elif R['status'] == 'lost':
                        title = title or f'{lg} Ladder: rung {R["n"]} lost'
                        lines.append(f"Rung {R['n']} lost. Ladder #{lad['id']} is over; a new $10 ladder starts.")
                    else:
                        title = title or f'{lg} Ladder: rung {R["n"]} pushed'
                        lines.append(f"Rung {R['n']} pushed; stake back, same rung again.")
                elif R['status'] in ('ready', 'placed') and (
                        not P or P['status'] == 'projected' or [L['id'] for L in P['legs']] != [L['id'] for L in R['legs']]):
                    title = title or f'{lg} Ladder: rung {R["n"]} is set'
                    lines.append(rung_set(R))
        if lines: out[lg] = (title, ' '.join(lines))
    return out


def load(path):
    try:
        with open(path) as f: return json.load(f)
    except Exception: return None


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    ap.add_argument('before')
    ap.add_argument('after', nargs='?', default=os.path.join(ROOT, 'odds_log', 'ladder', 'ladders.json'))
    ap.add_argument('--delay', type=int, default=90)
    ap.add_argument('--dry', action='store_true', help='print the alerts, send nothing')
    a = ap.parse_args(argv)
    before, after = load(a.before), load(a.after)
    if before is None or after is None:
        print('ladder_alert: no before/after ladder state, no alert'); return 0
    ev = events(before, after)
    if not ev: print('ladder_alert: no Ladder change'); return 0
    delay = a.delay
    for lg, (title, body) in ev.items():
        print(f'ladder_alert: {title} | {body}')
        if a.dry: continue
        subprocess.run([sys.executable, os.path.join(ROOT, 'scripts', 'push_alert.py'), 'bank', body, '--title', title,
                        '--kind', f'ladder.{lg.lower()}', '--tag', f'ladder-{lg.lower()}', '--delay', str(delay)])
        delay = 0   # the page is published once; later leagues need no extra wait
    return 0


if __name__ == '__main__':
    sys.exit(main())
