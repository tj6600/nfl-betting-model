"""Sunday afternoon Ladder update (Thomas, 2026-12-06): grade the Ladder's NFL legs from ESPN as soon as their game is
final (or, mid-game, as soon as a TD / Over / alt rung is already won), then pick the next rung, so a 1 PM rung that wins can be followed by a rung in a 4:05 or 4:25 PM game.

The regular NFL grading (nflmodel/record.py) waits for nflverse play-by-play, which the Sunday 5:07 PM run is the first
to see, so a rung in a 1 PM game used to stay open until after the late games had kicked off. ESPN's free box score
is final within minutes. Only the open Ladder rung's NFL legs are graded here; record.py still grades everything later
and keeps these results (it only adds to odds_log/bank/nfl_results.json). No Odds API key, no odds credits: the new
rung is chosen from the prices already on the built boards, and only from games that haven't kicked off (ladder.pick).

  python scripts/nfl_ladder_live.py            # one pass
Exit codes, for .github/workflows/ladder-nfl.yml's retry loop:
  0  a leg was graded and the Ladder page rebuilt (commit it); the new rung is printed as "NEW RUNG: ..."
  2  nothing left to wait for (no started, ungraded NFL leg in the open rung)
  3  waiting: a started NFL leg's game isn't final yet (or ESPN didn't answer)
"""
import os, sys, re, json, unicodedata
import datetime as dt
sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..'))
import ladder
from nflmodel import record as REC

ROOT = ladder.ROOT
RES = os.path.join(ROOT, 'odds_log', 'bank', 'nfl_results.json')
SB = 'https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard?dates={d}'
SUM = 'https://site.api.espn.com/apis/site/v2/sports/football/nfl/summary?event={e}'
TEAM = {'WSH': 'WAS', 'LAR': 'LA'}   # ESPN -> nflverse abbreviations (as scripts/nfl_injuries.py)
ET = dt.timezone(dt.timedelta(hours=-5))   # date of a game: any US offset works, NFL games start after 9 AM ET
STAT = {'Rush': ('rushing', 'rushingYards'), 'Rec': ('receiving', 'receivingYards'), 'Recs': ('receiving', 'receptions'),
        'Pass': ('passing', 'passingYards')}
TDS = [('rushing', 'rushingTouchdowns'), ('receiving', 'receivingTouchdowns'), ('kickReturns', 'kickReturnTouchdowns'),
       ('puntReturns', 'puntReturnTouchdowns')]


def _get(url):
    import urllib.request
    req = urllib.request.Request(url, headers={'User-Agent': 'Mozilla/5.0 (betting-model ladder)'})
    return json.load(urllib.request.urlopen(req, timeout=20))


def norm(name):
    s = unicodedata.normalize('NFKD', str(name)).encode('ascii', 'ignore').decode().lower()
    s = re.sub(r'[^a-z ]', '', s.replace('-', ' '))
    return ' '.join(w for w in s.split() if w not in ('jr', 'sr', 'ii', 'iii', 'iv', 'v'))


def box(game, start):
    """(final?, {normalized name: {(category, key): value}}) for 'AWAY @ HOME' on the day of start, or None."""
    d = ladder._t(start).astimezone(ET).strftime('%Y%m%d')
    away, home = game.split(' @ ')
    for e in _get(SB.format(d=d)).get('events', []):
        c = e['competitions'][0]
        side = {x['homeAway']: TEAM.get(x['team']['abbreviation'], x['team']['abbreviation']) for x in c['competitors']}
        if (side.get('away'), side.get('home')) != (away, home): continue
        st = c['status']['type']
        if st.get('state') == 'pre': return False, {}
        players = {}
        for t in _get(SUM.format(e=e['id'])).get('boxscore', {}).get('players', []):
            for cat in t.get('statistics', []):
                for a in cat.get('athletes', []):
                    p = players.setdefault(norm(a['athlete']['displayName']), {})
                    for k, v in zip(cat.get('keys', []), a.get('stats', [])):
                        try: p[(cat['name'], k)] = float(v)
                        except ValueError: pass
        return bool(st.get('completed')), players
    return None


def grade(leg, players, final=True):
    """'win' | 'loss' | 'push' | None (player not found: leave it to the 5:07 PM grader).
    Before the game is final only a clinched win counts (Thomas, 2026-12-06: "check if just the leg hit bc cmc scored
    a touchdown"): an anytime TD already scored, an Over already past its line, an alt rung already reached."""
    p = players.get(norm(_name(leg['label'])))
    if p is None: return None
    i = leg['id']
    if i.startswith('t-'):
        r = 'win' if sum(p.get(k, 0) for k in TDS) > 0 else 'loss'
        return r if final or r == 'win' else None
    m = REC.RX_Y.match(i)
    if m:
        a = p.get(STAT[m.group(2)], 0.0); x = (a - float(m.group(4))) * (1 if m.group(3) == 'Over' else -1)
        r = 'win' if x > 0 else 'push' if x == 0 else 'loss'
        return r if final or (r == 'win' and m.group(3) == 'Over') else None
    m = REC.RX_M.match(i)
    if m:
        r = 'win' if p.get(STAT[m.group(2)], 0.0) >= int(m.group(3)) else 'loss'
        return r if final or r == 'win' else None
    return None   # game lines aren't ladder legs


def _name(label):
    import calib
    return calib.player_name(label) or label


def pending(S, done, now):
    """NFL legs of the open rung (every book's ladder) whose game has started and that have no result yet."""
    out = []
    for B in ([S['leagues']['NFL']] if 'leagues' in S else [S]):   # the NFL ladder (one per league since 2026-12-06)
        lads = B.get('ladders') or []
        if not lads or lads[-1]['status'] != 'live' or not lads[-1]['rungs']: continue
        R = lads[-1]['rungs'][-1]
        if R['status'] not in ('ready', 'placed'): continue
        for L in R['legs']:
            if L['sport'] == 'NFL' and not L.get('projected') and L.get('day') and ladder._t(L['start']) <= now \
                    and not done.get(L['day'], {}).get(L['id']):
                out.append(L)
    return out


def rung_text(S):
    out = []
    for b, B in ([('NFL', S['leagues']['NFL'])] if 'leagues' in S else [('', S)]):
        lad = (B.get('ladders') or [None])[-1]
        if not lad or not lad['rungs']: continue
        R = lad['rungs'][-1]
        if R['status'] not in ('ready', 'projected'): continue
        legs = ' + '.join(f"{L['label']} ({ladder._et(L['start'], '%-I:%M %p')})" for L in R['legs'])
        out.append(f"{b + ' ' if b else ''}rung {R['n']}, ${R['stake']:.2f}: {legs}")
    return '; '.join(out)


def main():
    now = ladder._now()
    S = ladder.load()
    done = json.load(open(RES)) if os.path.exists(RES) else {}
    legs = pending(S, done, now)
    if not legs:
        print('Ladder: no started NFL leg waiting for a result.'); return 2
    new, wait, seen = 0, 0, {}
    for L in legs:
        k = (L['game'], L['start'])
        try:
            if k not in seen: seen[k] = box(L['game'], L['start'])
        except Exception as e:
            print('ESPN failed for', L['game'], e); seen[k] = None
        b = seen[k]
        if not b or (not b[0] and not b[1]):
            print(f"Waiting: {L['label']} ({L['game']}) not final yet."); wait += 1; continue
        r = grade(L, b[1], b[0])
        if r is None and not b[0]:
            print(f"Waiting: {L['label']} ({L['game']}) not clinched, game not final yet."); wait += 1; continue
        if r is None:
            print(f"Can't find {L['label']} in the ESPN box score; the 5:07 PM grading will settle it."); continue
        done.setdefault(L['day'], {})[L['id']] = r; new += 1
        print(f"Graded {L['label']} ({L['game']}): {r}")
    if not new:
        return 3 if wait else 2
    json.dump(done, open(RES, 'w'))
    import bank
    S = ladder.build(now, results=bank.results())
    t = rung_text(S)
    if t: print('NEW RUNG:', t)
    return 0


if __name__ == '__main__':
    sys.exit(main())
