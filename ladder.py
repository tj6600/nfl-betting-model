"""Ladder Challenge (Thomas, 2026-12-04): replaces Bank Builder on board/site/bank.html.

Start with $10 and try to win 10 bets in a row, each rung riding the whole balance. A loss busts the ladder and a new
one starts right away at $10. Once a ladder is won through rung 5 (about $60; rung 3 until 2026-12-06), the page says to take $10 out for the next
ladder (Thomas's pick), and the rest keeps climbing.

Picking a rung: the likeliest bet of 1 or 2 legs paying about 1.4x to 1.6x (NFL: 1 to 3 legs paying 1.45x to 1.85x, RET_BAND;
NHL: two Fanatics legs paying 1.5x to 1.6x, one leg only on a one-game day)
from the league's games in the next 7 days
(same day is fine). The ladder replay of 2026-12-04 found every heavy favorite we log hits about 5 points less often than the
book's price says, so nothing beats the price; going for the highest real chance is the best a rung can do.
- Real legs come from the built boards (bank.legs(raw=True, days=7)): Fanatics first, DraftKings otherwise, one book per
  rung, player props only (game lines and NHL moneylines graded worst), no flagged legs, no two legs from one game.
- Projected legs (ladder_proj.py) cover games whose lines aren't posted yet. A projected pick is shown with a
  "wait for lines" marker and is re-picked on every build; once a pick uses only real lines it is "Ready to bet", and it is
  still re-checked on every build until its first game starts (a better pick at newer prices replaces it).
- A rung whose first game has started counts as placed, and it is graded with the sport graders' leg results
  (bank.results(); NFL legs are graded by nflmodel/record.py through bank.nfl_wanted, which reads this log too).

One ladder per league (Thomas, 2026-12-06: "Split the NFL NBA and NHL ladders into 3 diff sections, and make the picks
respective to their own leagues"): NFL, NBA and NHL each climb their own ladder from their own $10, and a rung only uses
legs from that league. The page shows a league switch above each ladder.

State: odds_log/ladder/ladders.json {"leagues": {"NFL": {"ladders": [...]}, "NBA": ..., "NHL": ...}} (every ladder and
rung, with the time each pick was made). The single mixed ladder before the split moved to the league of its open rung.
No Odds API credits.
"""
import os, re, json, math, itertools, html, urllib.parse
import datetime as dt

ROOT = os.path.dirname(os.path.abspath(__file__))
LOG = os.path.join(ROOT, 'odds_log', 'ladder')
STATE = os.path.join(LOG, 'ladders.json')
SITE = os.path.join(ROOT, 'board', 'site')
STAKE, RUNGS = 10.0, 10
RET_LO, RET_HI = 1.38, 1.62          # a rung pays about 1.4x to 1.6x (1 or 2 legs)
PRICE_LO, PRICE_HI = -700, -150
P_MIN = 0.60
CASH_RUNG, CASH_AMT = 5, 10.0        # take $10 out once rung 5 is won (Thomas, 2026-12-06: "change the $10 takeout to rung 5 not 3")
PROJ_SHRINK = 0.975                  # a projection must beat a real line by 2.5% to be picked over it
SWITCH_MIN = 0.01                    # a "Lines out" rung switches to a new pick only if it is 1+ point likelier
FREEZE_MIN = 120                     # ...and not inside 2 hours of its first game (NFL inactives come out 90 minutes before
                                     # kickoff; 2026-12-26 a 3:28 PM switch put Thomas's Richardson rung on Chase Brown, inactive)
INJ_SKIP = {'NFL': ('Out', 'Doubtful', 'Questionable'), 'NBA': ('Out', 'Doubtful'), 'NHL': ('Out', 'Doubtful')}
ESPN_AB = {'NFL': {'WAS': 'WSH', 'LA': 'LAR'}, 'NHL': {'NJD': 'NJ', 'TBL': 'TB', 'LAK': 'LA', 'SJS': 'SJ'}, 'NBA': {'UTA': 'UTAH'}}
DAY_PENALTY = 0.003                  # 0.3 points a day: a later game has to be that much likelier to wait for it
LEAD_MIN = int(os.environ.get('LADDER_LEAD_MIN', 20))   # no leg whose game starts within 20 minutes (5 in the Sunday
                                     # 4 PM run, scripts/nfl_ladder_live.py, so a 4:25 PM game can follow a 1 PM rung)
SPORTS = ('NFL', 'NBA', 'NHL')       # Thomas: NFL, NBA and NHL only
GAME_KINDS = ('Game', 'Moneyline', 'Spread', 'Total', 'Puck line')
TOP_RET = 1.45                       # what a future rung is assumed to pay, for the page's "if every rung hits"

# NFL rungs (Thomas, 2026-12-09: "keep the payout within 1.45-1.85x ... if it's safer to choose two smaller legs than one
# bigger leg then do the more probable bet"): every NFL rung pays 1.45x to 1.85x, and 1, 2 or 3 legs (different games, one
# book) compete on chance. The NFL legs graded weeks 10-13 (1,935 unflagged props at 55%+) hit about what the board said
# overall, but the 80%+ legs that 2- and 3-leg rungs are made of hit about 2.5 points under it (80% vs 82.5%), and the
# books' heavy prices ask for 6-7 points more than those legs hit; so each extra leg is scored at LEG_COST of its chance and
# a parlay only wins when it is clearly likelier than the best single bet. Same-game pairs hit no better than their legs'
# product (no correlation to gain) and books price same-game parlays their own way, so legs still come from different games.
RET_BAND = {'NFL': (1.45, 1.85)}     # about -222 to -118 as one bet
PRICE_BAND = {'NFL': (-800, -118)}   # a single leg up to -118; three legs of about -700 still reach 1.45x
MAX_LEGS = {'NFL': 3}
LEG_COST = {'NFL': 0.97}
TOP_RET_OF = {'NFL': 1.55}

# NHL rungs (Thomas, 2027-01-01, picked "Fanatics 1.5-1.6x, two legs"): two Fanatics legs from different games paying 1.5x to
# 1.6x; a single leg only on a day with one NHL game. Replay of the saved NHL boards Nov 28-Dec 31 (one rung a day): this rule
# went 20-9 (69%, board said 62%) with one full 10-rung ladder, vs 21-9 at ~1.41x for the old 1-2 leg 1.38-1.62x rule and
# 19-10 for one Fanatics leg at 1.5-1.6x. Across ~7,000 graded NHL legs the heavy legs (-350 to -700) a pair is made of hit
# ~81% vs the board's ~78.5%, so the board undersells pairs a little; the sample is small, re-check it.
RET_BAND['NHL'] = (1.50, 1.60)
BOOK_ONLY = {'NHL': 'Fanatics'}
PAIR_FIRST = {'NHL'}
# ...leaning toward 1.6x (Thomas, 2027-01-01: "what if we did 1.6x ... Try to aim for it but it doesn't have to be every
# rung"): a pick's chance is scored times (pay / band low) ** LEAN, so 1.6x beats 1.5x when it is at most ~10% (about 6
# points) less likely. Replay Nov 28-Dec 31, Fanatics pairs: lean 0 paid 1.51x avg at 62.2% board chance (3% of rungs at
# 1.58x+); lean 1.5 paid 1.58x at 60.0% (55% of rungs at 1.58x+); lean 2 1.58x at 59.6%, lean 3 1.59x at 58.8%.
LEAN = {'NHL': 1.5}


def band(sport): return RET_BAND.get(sport, (RET_LO, RET_HI))
def price_ok(L): lo, hi = PRICE_BAND.get(L['sport'], (PRICE_LO, PRICE_HI)); return lo <= L['price'] <= hi
def top_ret(sport): return TOP_RET_OF.get(sport, TOP_RET)


def dec(a): return 1 + a / 100 if a > 0 else 1 + 100 / -a
def _t(s): return dt.datetime.fromisoformat(s.replace('Z', '+00:00')) if s else None
def _now(): return dt.datetime.now(dt.timezone.utc)


def load():
    S = json.load(open(STATE)) if os.path.exists(STATE) else {}
    if 'leagues' not in S:   # before the split (2026-12-06): one mixed ladder, kept whole in its open rung's league
        old = S.get('ladders') or []
        S = dict(leagues={sp: dict(ladders=[]) for sp in SPORTS})
        if old:
            lad = old[-1]
            S['leagues']['NBA']['ladders'] = old   # fixed up just below
    for sp in SPORTS: S['leagues'].setdefault(sp, dict(ladders=[]))
    _fix_mixed(S)
    _fix_cashout(S)
    return S


def _fix_cashout(S):
    """A live ladder that took its $10 out at an earlier rung than CASH_RUNG (rung 3 before 2026-12-06) puts it back: the
    balance and the open rung's stake grow by $10, unless that rung's bet is already placed."""
    for B in S['leagues'].values():
        lad = B['ladders'][-1] if B['ladders'] else None
        if not lad or lad['status'] != 'live' or not lad.get('cashed'): continue
        R = next((r for r in lad['rungs'] if r.get('cash_out')), None)
        if not R or R['n'] >= CASH_RUNG: continue
        op = lad['rungs'][-1] if lad['rungs'][-1]['status'] in ('projected', 'ready', 'placed') else None
        if op and op['status'] == 'placed': continue
        lad['balance'] = round(lad['balance'] + lad['cashed'], 2); lad['cashed'] = 0.0; R.pop('cash_out')
        if op: op['stake'] = lad['balance']


def _fix_mixed(S):
    """Thomas, 2026-12-06: "NFL should be on rung 2 since cmc is NFL related. NBA and nhl should start from rung one."
    A ladder from before the split belongs to the league of its first rung; an open rung from another league is dropped
    (that league starts its own ladder), and a fresh ladder there with nothing settled yet is replaced."""
    for sp in SPORTS:
        for lad in list(S['leagues'][sp]['ladders']):
            if not lad['rungs']: continue
            own = lad['rungs'][0]['legs'][0]['sport']
            if own == sp or own not in SPORTS: continue
            S['leagues'][sp]['ladders'].remove(lad)
            lad['rungs'] = [r for r in lad['rungs'] if r['status'] not in ('projected', 'ready', 'placed') or r['legs'][0]['sport'] == own]
            dest = S['leagues'][own]['ladders']
            dest[:] = [l for l in dest if any(r['status'] in ('won', 'lost', 'push') for r in l['rungs'])]
            dest.append(lad)
            for i, l in enumerate(dest, 1): l['id'] = i


def all_ladders(S):
    """[(league, ladder)] for every ladder in the state, for the graders (bank.nfl_wanted, scripts/nfl_ladder_live.py)."""
    if 'leagues' not in S: return [('', l) for l in S.get('ladders', [])]
    return [(sp, l) for sp, B in S['leagues'].items() for l in B['ladders']]


def save(S):
    os.makedirs(LOG, exist_ok=True)
    json.dump(S, open(STATE, 'w'), indent=1)


# ---------------- candidates
BOOKS = ('Fanatics', 'DraftKings', 'FanDuel')   # best price across all three (Thomas, 2026-12-06: "choose the optimal
                                                # choice from the best of those three sports book"); the page says where to bet


def hurt(sport):
    """{(ESPN team, player key)} on ESPN's injury report with a status that keeps a player off a rung (free; {} if ESPN fails).
    NFL Questionable counts too: Chase Brown (ankle, Questionable) was inactive 2026-12-26 after the ladder picked him."""
    if ('hurt', sport) not in _CANDS:
        import airead as AI
        _CANDS[('hurt', sport)] = {(t, AI.key(r.get('name') or '')) for t, rows in AI.espn_injuries(sport.lower()).items()
                                   for r in rows if r.get('status') in INJ_SKIP[sport]}
    return _CANDS[('hurt', sport)]


def is_hurt(L, who):
    """Is this leg's player on the injury report? Matched by name within the game's two teams (names repeat across teams)."""
    import airead as AI
    H = hurt(L['sport'])
    k = AI.key(who)
    return any((ESPN_AB[L['sport']].get(t, t), k) in H for t in L['game'].split(' @ '))


def real_legs(now):
    import bank
    out, offers = [], {}
    for L in bank.legs(now, raw=True, days=7):
        if L['sport'] not in SPORTS or L['book'] not in BOOKS: continue
        offers.setdefault((L['sport'], L['day'], L['id']), {})[L['book']] = int(L['price'])
        if L['kind'] in GAME_KINDS or L.get('flag') or L.get('flags'): continue
        if not price_ok(L) or L['p'] < P_MIN: continue
        w = bank._who(L)
        if is_hurt(L, w[1] if w else L['label'].replace(' anytime TD', '')): continue
        out.append(dict(sport=L['sport'], day=L['day'], id=L['id'], label=L['label'], kind=L['kind'], game=L['game'], start=L['start'],
                        price=int(L['price']), p=float(L['p']), book=L['book'], who=w[1] if w else L['label'], projected=False,
                        sid=L.get('sid'), fx=L.get('fx'), fd=L.get('fd'), note=(L.get('st') or {}).get('note'), st=L.get('st')))
    for L in out: L['offers'] = offers.get((L['sport'], L['day'], L['id']), {})
    return out


def proj_legs(now, have):
    import ladder_proj as LP
    out = []
    for L in LP.legs(now, 7, have):
        if price_ok(L) and L['p'] >= P_MIN and not is_hurt(L, L.get('who') or L['label']): out.append(L)
    return out


def pick(cands, now):
    """The best rung: highest chance (projections shrunk, later days penalised, each leg past the first scored at LEG_COST)
    paying the league's band (RET_LO to RET_HI; NFL 1.45x to 1.85x); the same bet at several books goes to the one that pays most."""
    soon = now + dt.timedelta(minutes=LEAD_MIN)
    C = [L for L in cands if _t(L['start']) and _t(L['start']) > soon]
    sport = C[0]['sport'] if C else None
    if sport in BOOK_ONLY: C = [L for L in C if L['book'] == BOOK_ONLY[sport] or L['projected']]
    lo, hi = band(sport)
    cost, most = LEG_COST.get(sport, 1.0), MAX_LEGS.get(sport, 2)
    days = lambda L: max(0.0, (_t(L['start']) - now).total_seconds() / 86400)
    score1 = lambda L: L['p'] * (PROJ_SHRINK if L['projected'] else 1)
    best = None

    def consider(ls):
        nonlocal best
        r = math.prod(dec(L['price']) for L in ls)
        if not lo <= r <= hi: return
        s = (round(math.prod(score1(L) for L in ls) * cost ** (len(ls) - 1) * (r / lo) ** LEAN.get(sport, 0)
                   - DAY_PENALTY * max(days(L) for L in ls), 9), r)
        if best is None or s > best[0]: best = (s, ls)

    def one_book(ls):   # one parlay, one book (projected legs take the real legs' book)
        return len({L['book'] for L in ls if not L['projected']}) <= 1

    def apart(ls):      # no two legs from one game or one player
        return len({L['game'] for L in ls}) == len(ls) and len({L['who'] for L in ls}) == len(ls)
    if sport in PAIR_FIRST:   # singles only on a day with a single game (no second game to pair with)
        from zoneinfo import ZoneInfo
        eday = lambda L: _t(L['start']).astimezone(ZoneInfo('America/New_York')).date()
        games = {}
        for L in C: games.setdefault(eday(L), set()).add(L['game'])
        for L in C:
            if len(games[eday(L)]) == 1: consider([L])
    else:
        for L in C: consider([L])
    top = sorted([L for L in C if dec(L['price']) <= hi / 1.12], key=lambda L: -score1(L))[:150]
    for a, b in itertools.combinations(top, 2):
        if apart([a, b]) and one_book([a, b]): consider([a, b])
    if most >= 3:   # three legs, each book on its own (its 30 likeliest legs short enough to fit)
        for bk in {L['book'] for L in C}:
            t3 = [L for L in top if L['book'] == bk or L['projected']][:30]
            for c in itertools.combinations(t3, 3):
                if apart(c) and one_book(c): consider(list(c))
    return best[1] if best else None


# ---------------- state machine
def _rung_from(ls, n, stake, stamp):
    proj = any(L['projected'] for L in ls)
    book = next((L['book'] for L in ls if not L['projected']), 'Fanatics')
    return dict(n=n, stake=round(stake, 2), status='projected' if proj else 'ready', picked=stamp, book=book,
                p=round(math.prod(L['p'] for L in ls), 4), ret=round(math.prod(dec(L['price']) for L in ls), 4),
                legs=[{k: L.get(k) for k in ('sport', 'day', 'id', 'label', 'kind', 'game', 'start', 'price', 'p', 'book', 'projected', 'note', 'sid', 'fx', 'fd', 'offers', 'st')} for L in ls])


def _grade_rung(R, res):
    rs = [res.get((L['sport'], L['day'], L['id'])) if not L.get('projected') else None for L in R['legs']]
    for L, r in zip(R['legs'], rs): L['result'] = r
    if 'loss' in rs: return 'lost'
    if any(r is None for r in rs): return None
    live = [L for L, r in zip(R['legs'], rs) if r == 'win']
    R['paid'] = round(math.prod(dec(L['price']) for L in live), 4) if live else 1.0
    return 'won' if live else 'push'


def step(S, now, cands_fn=None, results=None):
    """Advance every league's ladder."""
    import bank
    res = results if results is not None else bank.results()
    lf = os.path.join(LOG, 'live_results.json')   # NBA/NHL legs graded early by the Update ladder button (scripts/nfl_ladder_live.py --all)
    if os.path.exists(lf):
        for sp, days in json.load(open(lf)).items():
            for day, m in days.items():
                for i, r in m.items(): res.setdefault((sp, day, i), r)
    for sp in SPORTS:
        step1(S['leagues'][sp], now, lambda t, sp=sp: [L for L in (cands_fn(t) if cands_fn else candidates(t)) if L['sport'] == sp], res)
    return S


def step1(S, now, cands_fn, res):
    """Advance one league's ladders: grade a placed rung, start a new ladder after a bust or a top, (re)pick the open rung."""
    stamp = now.strftime('%Y-%m-%dT%H:%MZ')
    L = S['ladders']
    for _ in range(25):   # a few graded rungs can settle in one build
        if not L or L[-1]['status'] != 'live':
            L.append(dict(id=len(L) + 1, started=stamp, status='live', balance=STAKE, cashed=0.0, rungs=[]))
        lad = L[-1]
        R = lad['rungs'][-1] if lad['rungs'] and lad['rungs'][-1]['status'] in ('projected', 'ready', 'placed') else None
        if R and R['status'] in ('ready', 'placed'):
            if R['status'] == 'ready' and min(_t(x['start']) for x in R['legs']) <= now:
                R['status'] = 'placed'
            if R['status'] == 'ready' and not R.get('manual'):   # a rung Thomas picked by hand stays put
                # a "Lines out" rung is re-checked on every build until its first game starts, so newer prices (or a
                # game whose props were pulled days early, then re-priced) can still change it (Thomas, 2026-12-25:
                # "locking in a leg before today's prices came out is a bug"). It switches only when the new pick is at
                # least SWITCH_MIN likelier than the current legs at today's prices (or those legs are off the board), the
                # page says what it changed from, and ladder_alert.py pushes the change, in case the old pick was bet.
                C = cands_fn(now)
                ls = pick(C, now)
                key = lambda L: (L['sport'], L['day'], L['id'])
                if ls and [key(L) for L in ls] != [key(L) for L in R['legs']]:
                    cur = {key(L): L for L in C if not L['projected'] and L['book'] == R['book']}
                    have = [cur.get(key(L)) for L in R['legs']]
                    p_old = math.prod(L['p'] for L in have) if all(have) else 0.0
                    soon = min(_t(x['start']) for x in R['legs']) - dt.timedelta(minutes=FREEZE_MIN) <= now
                    if math.prod(L['p'] for L in ls) >= p_old + SWITCH_MIN and not (soon and all(have)):
                        N = _rung_from(ls, R['n'], lad['balance'], stamp)
                        N['was'] = dict(labels=[L['label'] for L in R['legs']], book=R['book'], p=R['p'], picked=R['picked'])
                        lad['rungs'][-1] = N
                break
            out = _grade_rung(R, res)
            if out is None: break
            R['status'], R['settled'] = out, stamp
            if out == 'lost':
                lad.update(status='busted', ended=stamp, lost=R['stake'], balance=0.0); continue
            lad['balance'] = round(R['stake'] * R.get('paid', 1.0), 2)
            if out == 'won' and R['n'] >= CASH_RUNG and not lad['cashed'] and lad['balance'] > CASH_AMT * 2:
                lad['cashed'] = CASH_AMT; lad['balance'] = round(lad['balance'] - CASH_AMT, 2); R['cash_out'] = CASH_AMT
            if sum(r['status'] == 'won' for r in lad['rungs']) >= RUNGS:
                lad.update(status='topped', ended=stamp); continue
            continue   # pick the next rung on the next pass
        # open rung: none yet, or a projection we can improve on
        ls = pick(cands_fn(now), now)
        n = sum(r['status'] == 'won' for r in lad['rungs']) + 1
        if R: lad['rungs'].pop()
        if ls: lad['rungs'].append(_rung_from(ls, n, lad['balance'], stamp))
        break
    return S


_CANDS = {}


def candidates(now):
    if now not in _CANDS:
        real = real_legs(now)
        _CANDS[now] = real + proj_legs(now, {L['game'] for L in real if L['kind'] != 'TD'})   # NFL TD lines post before the yards props
    return _CANDS[now]


# ---------------- record
def record(S):
    lads = S['ladders']
    busted = [l for l in lads if l['status'] == 'busted']
    climbed = lambda l: sum(r['status'] == 'won' for r in l['rungs'])
    return dict(ladders=len(lads), busted=len(busted), buyins_lost=len(busted), out_of_pocket=round(STAKE * len(busted), 2),
                lost=round(sum(l.get('lost', 0) for l in busted), 2), cashed=round(sum(l.get('cashed', 0) for l in lads), 2),
                topped=sum(l['status'] == 'topped' for l in lads), best=max([climbed(l) for l in lads] or [0]),
                rungs_won=sum(climbed(l) for l in lads), rungs_lost=len(busted))


# ---------------- page
def _et(s, fmt='%a %-I:%M %p'):
    import timefmt
    from zoneinfo import ZoneInfo
    return _t(s).astimezone(ZoneInfo('America/New_York')).strftime(timefmt.tf(fmt))


def _money(x): return f'${x:,.2f}'


def _leg_html(L):
    e = html.escape
    res = L.get('result')
    st = _st_of(L)
    mark = {'win': '<span class="lw">✓</span>', 'loss': '<span class="ll">✗</span>', 'push': '<span class="lp">push</span>'}.get(res, '')
    price = ('~ ' if L.get('projected') else '') + (f"{L['price']:+d}" if L['price'] > 0 else str(L['price']))
    note = f'<div class="lnote">{e(L["note"])}</div>' if L.get('note') else ''
    of = L.get('offers') or {}
    if len(of) > 1 and not L.get('projected'):   # where it pays most, and what the other books pay
        fmt = lambda a: f'{a:+d}' if a > 0 else str(a)
        note += ('<div class="lnote">Best price at <b>' + e(L['book']) + '</b> · '
                 + 'others: ' + ' · '.join(f'{e(b)} {fmt(a)}' for b, a in sorted(of.items(), key=lambda x: -dec(x[1])) if b != L['book']) + '</div>')
    name = (f'<button type="button" class="pname" data-pk="{e(st["pk"])}" data-st="{e(json.dumps(st))}" data-sport="{e(L["sport"])}" '
            f'data-label="{e(show(L["label"]))}" title="See his games">{e(show(L["label"]))}</button>') if st else f'<b>{e(show(L["label"]))}</b>'
    return (f'<div class="leg" data-key="{e(str(L.get("day")) + "|" + L["id"])}"><div>{name} <span class="lres">{mark}</span><div class="lmeta">{e(L["sport"])} · <span data-tm="{e(str(L["sport"]).lower())}|{e(L["game"])}">{e(L["game"])}</span> · {_et(L["start"])}'
            f'</div>{note}</div><span class="lprice">{price}</span></div>')


# player card (Thomas, 2026-12-06: "Allow the user to click on the players name to view their stats"): a leg's player opens the
# sport pages' card (board/site/player.js) from his game log, which multi.py keeps in PLAYERS while the boards are read
_USED = {}


def _st_of(L):
    import multi as MU
    st = L.get('st')
    if not st:   # rungs picked before the card existed: look the leg up on today's boards
        for c in _CANDS.get(_PAGE_NOW, []):
            if (c['sport'], c['day'], c['id']) == (L['sport'], L.get('day'), L['id']) and c.get('st'): st = c['st']; break
    if not st or st.get('pk') not in MU.PLAYERS: return None
    _USED[st['pk']] = MU.PLAYERS[st['pk']]
    return {k: st[k] for k in ('pk', 'col', 'line', 'side') if st.get(k) is not None}


_PAGE_NOW = None


def _check_leg(L):
    """What the page's Check results button needs to grade a rung leg from ESPN (liveCheck in board/head.html, the record
    pages' Refresh results): [key, ET date, ESPN lookup, price, p, [], []]. Thomas, 2026-12-06: "a button ... that makes it
    refresh". It shows the result right away; the ladder itself moves on at the next update (or the Ladder workflow)."""
    import calib as CAL, csv, glob
    if L.get('projected') or not L.get('day'): return None
    try:
        if L['sport'] == 'NFL':
            from nflmodel import record as REC
            x = REC.grade_x(L['day'], L['id'], L['game'], L['label']); x = CAL.compact_x(x) if x else None
        else:
            fs = sorted(glob.glob(os.path.join(ROOT, 'odds_log', L['sport'].lower(), 'picks', f"{L['day']}_*.csv")))
            r = next((r for f in fs for r in csv.DictReader(open(f)) if r['id'] == L['id']), None)
            x = CAL.compact_x(CAL.csv_x(L['sport'], r)) if r else None
    except Exception:
        x = None
    if not x: return None
    return [f"{L['day']}|{L['id']}", _et(L['start'], '%Y-%m-%d'), x, L['price'], L['p'], [], []]


# Refresh (Thomas, 2026-12-16: "a refresh button for the ladder so the user can ask you to recheck probabilities on the chosen
# leg ... for all three ladders"): the button asks the gooner-odds Worker (/ladder-refresh/<league>), which starts the Ladder
# refresh workflow: scripts/ladder_refresh.py re-prices this rung from the books' current odds (only its markets), checks
# ESPN's injury report and has the AI read its player(s), then rebuilds this page. The rung is re-picked only if a leg is void.
def show(label):
    """Label as the books show it: an Over 0.5 / 1.5 receptions line is the "1+ / 2+ receptions" alt bet at Fanatics
    (Thomas, 2027-01-01: "pittman over 0.5 receptions ... isn't a line")."""
    return re.sub(r'\bOver (\d+)\.5 receptions\b', lambda m: f'{int(m.group(1)) + 1}+ receptions', label)


def _refresh_cost(R):
    """Odds API credits a refresh of this rung costs: one per market (main + alt ladder), per game."""
    if R['status'] == 'projected': return 0
    n = 0
    for L in R['legs']:
        n += 1 if (L['sport'] == 'NFL' and L['kind'] == 'TD') or (L['sport'] == 'NBA' and L['kind'].startswith('Alt')) else 2
    return n


def _refresh_html(R, sport):
    e = html.escape
    c = _refresh_cost(R)
    cost = 'no odds credits (no lines yet)' if not c else f'about {c} odds credit{"s" if c != 1 else ""}, free if rechecked in the last 10 minutes'
    return (f'<button type="button" class="chkbtn rfbtn" data-lg="{e(sport.lower())}" data-at="{e((R.get("refresh") or {}).get("at", ""))}">'
            f'<span class="ico">⟳</span> Refresh chance</button>'
            f'<p class="rfmsg muted" aria-live="polite">Rechecks this rung\'s price at all three books, the injury report and the AI read ({cost}), '
            f'then re-prices the 5 next-best picks (about 5-10 more credits) and switches if one is 1+ point likelier. Takes about 3 minutes.</p>')


# Place bet (Thomas, 2026-12-27: "ladder should also have link to place the parlay"): the open rung's legs load in the named
# book's betslip, from the ids each leg already carries (Fanatics fx / FanDuel fd from includeLinks, DraftKings sid). No credits.
def _bet_url(book, legs):
    """(url, legs linked) for a slip at one book, or (None, 0) when no leg carries that book's id."""
    import books as B
    if book == 'Fanatics':
        xs = [L['fx'] for L in legs if L.get('fx')]; return (B.fanatics_url(xs) if xs else None), len(xs)
    if book == 'FanDuel':
        xs = [L['fd'] for L in legs if L.get('fd')]; return (B.fanduel_url(xs) if xs else None), len(xs)
    xs = [L['sid'] for L in legs if isinstance(L.get('sid'), str) and L['sid']]
    return ('https://sportsbook.draftkings.com/?outcomes=' + '+'.join(urllib.parse.quote(x, safe='') for x in xs) if xs else None), len(xs)


def _bet_html(R, now):
    e = html.escape
    if any(_t(L['start']) and _t(L['start']) <= now for L in R['legs']):
        return '<p class="betnote muted">A game in this rung has started, so the betslip link is off.</p>'
    url, n = _bet_url(R['book'], R['legs'])
    if not url: return f'<p class="betnote muted">No betslip link from {e(R["book"])} for this one: find it in the app by hand.</p>'
    label = f'Place bet at {e(R["book"])}' if n == len(R['legs']) else f'Open {n} of {len(R["legs"])} legs at {e(R["book"])}'
    tip = ('Opens the betslip with every leg loaded. Enter ' + _money(R['stake']) + ' and check the price matches before you bet.'
           if n == len(R['legs']) else 'Add the other leg' + ('s' if len(R['legs']) - n > 1 else '') + ' by hand, then enter ' + _money(R['stake']) + '.')
    return (f'<a class="betbtn" href="{e(url)}" target="_blank" rel="noopener">{label} <span aria-hidden="true">↗</span></a>'
            f'<p class="betnote muted">{tip}</p>')


def _late_html(R):
    """Note on a rung switched by hand after one of its games had already started (kept on the record)."""
    t = R.get('late')
    if not t: return ''
    e = html.escape
    return (f'<div class="rfnote"><b>Switched after puck drop:</b> picked {_et(t["at"].replace("Z", ":00Z"), "%a %-I:%M %p")} ET, '
            f'after {e(", ".join(t["games"]))} had started. {e(t.get("note") or "")}</div>')


def _was_html(R):
    w = R.get('was')
    if not w: return _late_html(R)
    e = html.escape
    when = _et(R["picked"].replace("Z", ":00Z"), "%a %-I:%M %p")
    if R.get('manual'):
        return f'<div class="rfnote">Your pick: switched {when} ET from {e(" + ".join(map(show, w["labels"])))} ({e(w["book"])}, {w["p"] * 100:.0f}%). Newer prices won\'t change it.</div>' + _late_html(R)
    return (f'<div class="rfnote">Changed {when} ET from {e(" + ".join(map(show, w["labels"])))} '
            f'({e(w["book"])}, {w["p"] * 100:.0f}%) after newer prices. If you already bet that one, tell Claude so the ladder grades your bet.</div>')


def _refreshed_html(R):
    f = R.get('refresh')
    if not f: return ''
    e = html.escape
    w = f.get('was') or {}
    pct = lambda x: f'{x * 100:.1f}%' if x is not None else '?'
    pr = lambda a: ' / '.join(f'{x:+d}' if x > 0 else str(x) for x in a)
    px = '' if w.get('prices') == [L['price'] for L in R['legs']] and w.get('book') == R['book'] else \
        f' · price {pr(w.get("prices") or [])} ({e(str(w.get("book")))}) → <b>{pr([L["price"] for L in R["legs"]])}</b> ({e(R["book"])})'
    moved = (f'chance {pct(w.get("p"))} → <b>{pct(R["p"])}</b> · pays {w.get("ret", R["ret"]):.2f}x → <b>{R["ret"]:.2f}x</b>{px}'
             if not f.get('repicked') else f'<b>new pick</b>: {e(", ".join(f["repicked"]))} {"is" if len(f["repicked"]) == 1 else "are"} out or off the board')
    rows = []
    for li in f.get('legs', []):
        bits = [f'injury report: {e(li["inj"])}' if li.get('inj') else 'not on the injury report',
                f'odds: {e(li["odds"])}' if li.get('odds') else '']
        if li.get('ai'): bits.append(f'AI read: {e(li["ai"])}')
        rows.append(f'<li><b>{e(li["who"])}</b>: ' + ' · '.join(b for b in bits if b) + '</li>')
    note = f'<div class="rfnote">{e(f["game_note"])}</div>' if f.get('game_note') else ''
    rv = f.get('rivals')
    if rv and rv.get('n'):   # the next-best picks re-priced in the same tap (2027-01-01)
        b = rv.get('best') or {}
        held = f' ({rv["held"]} legs kept board prices: no credits left today)' if rv.get('held') else ''
        if rv.get('switched'): res = 'one of them came out at least 1 point likelier, so it is the rung now'
        elif rv.get('kept'): res = (f'best was {e(" + ".join(map(show, b.get("labels", []))))} at {pct(b.get("p"))}, but this rung stays: {e(rv["kept"])}')
        else: res = 'none beat this rung at today\'s prices' + (f' (next best {e(" + ".join(map(show, b["labels"])))}, {pct(b["p"])})' if b.get('labels') and b['labels'] != [L['label'] for L in R['legs']] else '')
        rows.append(f'<li><b>Other picks</b>: rechecked the {rv["n"]} next best ({rv.get("credits", 0)} credits){held}; {res}</li>')
    return (f'<div class="rfbox"><div>Rechecked {_et(f["at"].replace("Z", ":00Z"), "%a %-I:%M %p")} ET: {moved}</div>'
            f'<ul>{"".join(rows)}</ul>{note}<div class="rfnote">The AI read is shown for context; it does not change the chance (it has not beaten the board yet).</div></div>')


def _bar(lad, live=False):
    cells = []
    for i in range(1, RUNGS + 1):
        r = next((x for x in lad['rungs'] if x['n'] == i and x['status'] in ('won', 'lost')), None)
        cls = 'w' if r and r['status'] == 'won' else 'l' if r and r['status'] == 'lost' else 'n' if live and i == _cur_n(lad) else ''
        cells.append(f'<span class="{cls}"></span>')
    return '<div class="minibar">' + ''.join(cells) + '</div>'


def _cur_n(lad): return sum(r['status'] in ('won',) for r in lad['rungs']) + 1


def page(Sall, now):
    global _PAGE_NOW
    _PAGE_NOW = now
    candidates(now)   # the boards' legs and player logs, for the player buttons
    sw = ''.join(f'<button type="button" class="lg" aria-pressed="{"true" if i == 0 else "false"}" data-lg="{sp}">{sp}<small>{_lg_tag(Sall["leagues"][sp])}</small></button>'
                 for i, sp in enumerate(SPORTS))
    secs = ''.join(f'<section class="league" data-lg="{sp}"{"" if i == 0 else " hidden"}>{page1(Sall["leagues"][sp], now, sp)}</section>' for i, sp in enumerate(SPORTS))
    return (f'<main class="lad"><div class="lgs" role="group" aria-label="League">{sw}</div>{secs}'
            f'<p class="foot muted">Each league climbs its own ladder from its own $10. A rung is the likeliest bet from that league\'s games in the next 7 days, paying about 1.45x to 1.85x for NFL '
            f'(1, 2 or 3 legs, whichever is likelier) 1.4x to 1.6x for NBA (1 or 2 legs), at whichever of Fanatics, DraftKings or FanDuel pays most, and 1.5x to 1.6x for NHL (two Fanatics legs from different games, leaning toward 1.6x; one leg on a one-game day). "Projected" picks use our own numbers before the books post lines. '
            f'Updated {_et(now.strftime("%Y-%m-%dT%H:%M:%SZ"), "%a %b %-d, %-I:%M %p")} ET. <a href="bank_old.html">Old Bank Builder record</a></p></main>'
            + '<script type="application/json" id="lad-players">' + json.dumps(_USED).replace('</', '<\\/') + '</script>')


def _lg_tag(S):
    if not S['ladders']: return 'starting'
    lad = S['ladders'][-1]
    return f'rung {_cur_n(lad)} · {_money(lad["balance"])}'


def page1(S, now, sport):
    e = html.escape
    if not S['ladders']:
        return f'<section class="card"><h2>{sport} ladder</h2><p class="muted">Starts with $10 on the next board update.</p></section>'
    lad = S['ladders'][-1]
    R = lad['rungs'][-1] if lad['rungs'] and lad['rungs'][-1]['status'] in ('projected', 'ready', 'placed') else None
    cur = _cur_n(lad)
    bal = lad['balance']
    nxt = round(bal * (R['ret'] if R else top_ret(sport)), 2)
    # what each rung's balance would be: won rungs as they paid, the open one at its pick, later ones at about 1.45x
    amt, b = {}, STAKE
    for i in range(1, RUNGS + 1):
        r = next((x for x in lad['rungs'] if x['n'] == i and x['status'] == 'won'), None)
        if r: amt[i] = r['stake'] * r.get('paid', r['ret']); b = amt[i] - r.get('cash_out', 0); continue   # shown before the $10 comes out
        b = bal * (R['ret'] if R else top_ret(sport)) if i == cur else b * top_ret(sport)
        amt[i] = b
        if i == CASH_RUNG and not lad['cashed']: b -= CASH_AMT   # the $10 taken out after the cash-out rung stops climbing
    past = {r['n']: r for r in lad['rungs'] if r['status'] == 'won' and r['n'] < cur}
    steps = []
    cashtag = f'<span class="cashtag">{"took" if lad["cashed"] else "take"} ${CASH_AMT:.0f} out</span>'
    for i in range(RUNGS, 0, -1):
        cls = 'done' if i < cur else 'now' if i == cur else 'next'
        val = _money(amt[i])   # every rung shows what it pays back in total if it hits (the stake is the Balance tile;
                                # Thomas, 2026-12-06: "rung 3 and rung 4 are the same number")
        tick = ' ✓' if i < cur else ''
        # a climbed rung is a button: tap it to see the bet that rung said (Thomas, 2026-12-20)
        tr = (f'<button type="button" class="tread {cls}" data-past="{i}" aria-expanded="false" title="See rung {i}\'s bet">' if i in past
              else f'<div class="tread {cls}">')
        steps.append(f'<div class="lstep" style="padding-left:calc((100% - 150px) * {(i - 1) / (RUNGS - 1):.3f})">{tr}<span>{i}{tick}</span><span>{val}</span>'
                     f'{"</button>" if i in past else "</div>"}{cashtag if i == CASH_RUNG else ""}</div>')
    # next-step card
    if R:
        st = R['status']
        stages = [('projected', 'Projected'), ('ready', 'Lines out'), ('placed', 'Bet placed'), ('settled', 'Settled')]
        on = {'projected': 0, 'ready': 1, 'placed': 2}[st]
        bar = ''.join(f'<span class="stg{" on" if k == on else " past" if k < on else ""}">{t}</span>' for k, (_, t) in enumerate(stages))
        warn = ('<div class="wait">Wait for real lines before placing this. The pick may change when they post.</div>' if st == 'projected'
                else f'<div class="go">Bet {_money(R["stake"])} at {e(R["book"])} as a {len(R["legs"])}-leg {"parlay" if len(R["legs"]) > 1 else "straight bet"}.</div>'
                     + ('' if R.get('manual') else f'<div class="rfnote">Until the game starts, newer prices can still swap this for a pick at least 1 point likelier (you get an alert if so).</div>') if st == 'ready'
                else '<div class="go">Placed. Waiting on results.</div>')
        chk = [c for c in (_check_leg(L) for L in R['legs']) if c] if st != 'projected' else []
        btn = (f'<button type="button" class="chkbtn" data-chk="{e(json.dumps(chk))}" data-sport="{e(sport.lower())}"><span class="ico">↻</span> Check results</button>'
               f'<p class="chkmsg muted" aria-live="polite"></p>') if chk else ''
        if st in ('ready', 'projected') and min(_t(x['start']) for x in R['legs']) > now:
            btn = _refresh_html(R, sport) + btn
        if st == 'ready': btn = _bet_html(R, now) + btn
        card = (f'<section class="card"><div class="chead"><h2>Rung {R["n"]}</h2><span class="muted">{R["p"] * 100:.0f}% to hit · {R["ret"]:.2f}x</span></div>'
                f'<div class="stages">{bar}</div>' + ''.join(_leg_html(L) for L in R['legs']) + _was_html(R) + _refreshed_html(R) + warn + btn + '</section>')
    else:
        card = f'<section class="card"><h2>Next step</h2><p class="muted">No {sport} bet in the next 7 days pays {band(sport)[0]:.2f}x to {band(sport)[1]:.2f}x at a good chance yet. The ladder checks again after every board update.</p></section>'
    cash = ''
    if lad.get('cashed') and cur == CASH_RUNG + 1 and (not R or R['status'] != 'placed'):
        cash = f'<div class="cash"><b>Rung {CASH_RUNG} won: take {_money(CASH_AMT)} out now.</b> That pays for your next ladder. The other {_money(bal)} keeps climbing.</div>'
    elif lad.get('cashed'):
        cash = f'<div class="cash">You took {_money(lad["cashed"])} out after rung {CASH_RUNG}, so this ladder has already paid back its buy-in.</div>'
    rec = record(S)
    tiles = (f'<div class="tiles"><div class="tile"><div class="tl">Balance</div><div class="tv pos">{_money(bal)}</div></div>'
             f'<div class="tile"><div class="tl">Win next</div><div class="tv">{_money(nxt)}</div></div>'
             f'<div class="tile"><div class="tl">Top</div><div class="tv gold">{_money(amt[RUNGS])}</div></div></div>')
    climb = (f'<section class="climb"><div class="ctitle"><h1>{sport} #{lad["id"]}</h1><div class="muted">{cur - 1} rung{"s" if cur - 1 != 1 else ""} climbed. '
             f'{RUNGS - cur + 1} to go.</div></div>' + ''.join(steps) + '</section>')
    if past:   # what each climbed rung bet, shown when its step is tapped
        climb += (f'<p class="pasthint muted">Tap a climbed rung to see its bet.</p>' + ''.join(
            f'<section class="card pastrung" data-n="{n}" hidden><div class="chead"><h2>Rung {n} · won</h2>'
            f'<span class="muted">{r["p"] * 100:.0f}% to hit · {r["ret"]:.2f}x</span></div>'
            + ''.join(_leg_html(L) for L in r['legs']) + _late_html(r)
            + f'<div class="go">Bet {_money(r["stake"])} at {e(r.get("book") or "")} · paid {_money(r["stake"] * r.get("paid", r["ret"]))}</div></section>'
            for n, r in sorted(past.items())))
    # record tab
    cards = []
    for l in reversed(S['ladders']):
        won = [r for r in l['rungs'] if r['status'] in ('won', 'lost', 'push')]
        when = _et(l['started'], '%b %-d')
        if l['status'] == 'live': tag = f'<span class="gold">rung {_cur_n(l)} · {_money(l["balance"])}</span>'
        elif l['status'] == 'busted': tag = f'<span class="neg">busted rung {won[-1]["n"]} · -{_money(l["lost"])}</span>'
        else: tag = f'<span class="pos">topped · {_money(l["balance"])}</span>'
        rows = ''.join(f'<details class="rrow"><summary><span>{r["n"]} · {" + ".join(sorted({x["sport"] for x in r["legs"]}))} · {len(r["legs"])} leg{"s" if len(r["legs"]) > 1 else ""}</span>'
                       + (f'<span class="pos">won → {_money(r["stake"] * r.get("paid", r["ret"]))}</span>' if r['status'] == 'won'
                          else f'<span class="neg">lost {_money(r["stake"])}</span>' if r['status'] == 'lost' else '<span class="muted">push</span>')
                       + '</summary>' + ''.join(_leg_html(x) for x in r['legs']) + '</details>' for r in won)
        cards.append(f'<div class="lcard{" live" if l["status"] == "live" else ""}"><div class="lhead"><b>{sport} #{l["id"]} · {when}</b>{tag}</div>{_bar(l, l["status"] == "live")}{rows}</div>')
    rtiles = (f'<div class="tiles two"><div class="tile"><div class="tl">$10 buy-ins lost</div><div class="tv">{rec["buyins_lost"]} <small>({_money(rec["out_of_pocket"])} of your money)</small></div></div>'
              f'<div class="tile"><div class="tl">Lost when busted</div><div class="tv neg">{_money(rec["lost"])}</div></div>'
              f'<div class="tile"><div class="tl">Cashed out</div><div class="tv pos">{_money(rec["cashed"])}</div></div>'
              f'<div class="tile"><div class="tl">Best climb</div><div class="tv gold">Rung {rec["best"]}</div></div></div>'
              f'<div class="rule">Money in: {_money(STAKE * rec["ladders"])} ({rec["ladders"]} buy-in{"s" if rec["ladders"] != 1 else ""}). Money out: {_money(rec["cashed"])}.</div>'
              f'<div class="rule"><b>Cash-out rule:</b> once a ladder wins rung {CASH_RUNG} (about $60), take {_money(CASH_AMT)} out for the next ladder. The rest keeps climbing.</div>')
    body = (f'<div class="tabs" role="tablist"><button type="button" role="tab" aria-selected="true" data-t="climb">Ladder</button>'
            f'<button type="button" role="tab" aria-selected="false" data-t="rec">Record</button></div>'
            f'<div class="t-climb">{tiles}{cash}{climb}{card}</div>'
            f'<div class="t-rec" hidden><h1>{sport} record</h1>{rtiles}<h2>Ladders</h2>{"".join(cards)}</div>')
    return body


CSS = """
.lad { max-width: 520px; margin: 0 auto; padding: 12px 16px 40px; font-family: var(--body); color: var(--ink); }
.lad h1 { font: 700 30px/1 var(--display); margin: 0; } .lad h2 { font: 700 20px var(--display); margin: 0; }
.lad .muted { color: var(--muted); } .lad .pos { color: var(--pos); } .lad .neg { color: var(--neg); } .lad .gold { color: var(--gold); }
.tabs { display: flex; gap: 6px; margin-bottom: 12px; }
.tabs button { min-height: 40px; flex: 1; border: 1px solid var(--line); background: var(--panel); color: var(--muted); border-radius: 999px; font: 700 15px var(--display); letter-spacing: .06em; text-transform: uppercase; }
.tabs button[aria-selected="true"] { background: var(--ink); color: var(--bg); border-color: var(--ink); }
.tiles { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; margin-bottom: 12px; }
.tiles.two { grid-template-columns: repeat(2, minmax(0, 1fr)); }
.tile { background: var(--panel); border: 1px solid var(--line); border-radius: 10px; padding: 10px; min-width: 0; }
.tl { font-size: 11px; color: var(--muted); text-transform: uppercase; letter-spacing: .06em; }
.tv { font: 700 24px var(--display); } .tv small { font: 500 13px var(--body); color: var(--muted); }
.climb { position: relative; display: flex; flex-direction: column; gap: 4px; padding: 6px 0 12px; }
.ctitle { position: absolute; top: 4px; left: 0; max-width: 45%; } .ctitle .muted { font-size: 13px; margin-top: 4px; }
.lstep { display: flex; align-items: center; gap: 6px; } .cashtag { font-size: 11px; font-weight: 700; color: var(--pos); white-space: nowrap; }
.tread { width: 150px; flex: none; height: 32px; box-sizing: border-box; display: flex; align-items: center; justify-content: space-between; padding: 0 10px; border-radius: 4px 4px 0 0; font-size: 13px; }
.tread.done { background: var(--turf); color: #fff; border-bottom: 4px solid color-mix(in srgb, var(--turf) 60%, #000); font-weight: 600; }
.tread.now { background: var(--gold); color: var(--bg); border-bottom: 4px solid color-mix(in srgb, var(--gold) 65%, #000); font-weight: 700; }
.tread.next { border: 1px dashed var(--line); border-bottom: 4px solid var(--line); color: var(--muted); }
.card { background: var(--panel); border: 1px solid var(--line); border-radius: 10px; padding: 14px; display: flex; flex-direction: column; gap: 10px; }
.chead { display: flex; justify-content: space-between; align-items: center; gap: 8px; } .chead .muted { font-size: 13px; }
.stages { display: flex; gap: 6px; } .stg { flex: 1; text-align: center; padding: 6px 0; border-radius: 6px; background: var(--bg); color: var(--muted); font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: .03em; }
.stg.on { background: var(--gold); color: var(--bg); } .stg.past { background: var(--turf-soft); color: var(--turf); }
.leg { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 4px 10px; font-size: 14px; padding: 6px 0; border-top: 1px solid var(--line); }
.lpnote { font-size: 11px; margin: -4px 0 0; } .lpnote:empty { display: none; }
.lmeta, .lnote { font-size: 12px; color: var(--muted); } .lprice { font-weight: 600; white-space: nowrap; }
.lw { color: var(--pos); font-weight: 700; } .ll { color: var(--neg); font-weight: 700; } .lp { color: var(--muted); font-size: 12px; }
.wait { font-size: 13px; color: var(--gold); font-weight: 600; } .go { font-size: 13px; color: var(--pos); font-weight: 600; }
.cash, .rule { background: var(--turf-soft); border: 1px solid var(--turf); border-radius: 10px; padding: 10px 12px; font-size: 13px; margin-bottom: 12px; line-height: 1.4; }
.foot { font-size: 12px; margin-top: 14px; line-height: 1.5; }
.t-rec h1 { margin-bottom: 12px; } .t-rec h2 { margin: 8px 0; }
.lgs { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 6px; margin-bottom: 10px; }
.lg { min-height: 52px; border: 1px solid var(--line); background: var(--panel); color: var(--ink); border-radius: 10px; font: 700 18px var(--display); display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 2px; }
.lg small { font: 500 11px var(--body); color: var(--muted); }
.lg[aria-pressed="true"] { border: 2px solid var(--gold); background: color-mix(in srgb, var(--gold) 14%, var(--panel)); }
.lcard { background: var(--panel); border: 1px solid var(--line); border-radius: 10px; padding: 12px; margin-bottom: 8px; display: flex; flex-direction: column; gap: 8px; }
.lcard.live { border-color: var(--gold); }
.lhead { display: flex; justify-content: space-between; gap: 8px; font-size: 14px; flex-wrap: wrap; }
.minibar { display: grid; grid-template-columns: repeat(10, minmax(0, 1fr)); gap: 3px; }
.minibar span { height: 8px; border-radius: 2px; background: var(--line); } .minibar .w { background: var(--pos); } .minibar .l { background: var(--neg); } .minibar .n { background: var(--gold); }
.rrow summary { display: flex; justify-content: space-between; font-size: 13px; color: var(--muted); cursor: pointer; padding: 4px 0; list-style: none; min-height: 28px; align-items: center; }
.rrow summary::-webkit-details-marker { display: none; }
.betbtn { align-self: stretch; display: flex; align-items: center; justify-content: center; min-height: 46px; padding: 0 16px; border-radius: 999px; background: var(--pos); color: var(--bg); font: 700 16px var(--display); letter-spacing: .04em; text-transform: uppercase; text-decoration: none; }
.betnote { margin: -4px 0 0; font-size: 12px; }
.chkbtn { align-self: flex-start; min-height: 40px; padding: 0 14px; border-radius: 999px; border: 1px solid var(--line); background: var(--bg); color: var(--ink); font: 700 14px var(--display); letter-spacing: .04em; text-transform: uppercase; cursor: pointer; }
.chkbtn[aria-busy="true"] { opacity: .6; } .chkbtn:disabled { cursor: default; } .chkbtn .ico { font-size: 16px; margin-right: 4px; }
.rfbox { font-size: 13px; border: 1px solid var(--line); border-radius: 10px; padding: 8px 10px; background: var(--bg); }
.rfbox ul { margin: 6px 0 0; padding-left: 18px; } .rfbox li { margin: 2px 0; } .rfnote { color: var(--muted); margin-top: 6px; }
.rfmsg { font-size: 12px; margin: -4px 0 0; } .rfmsg.ok { color: var(--pos); } .rfmsg.bad { color: var(--neg); }
.chkmsg { font-size: 13px; margin: 0; } .chkmsg.ok { color: var(--pos); } .chkmsg.bad { color: var(--neg); }
button.tread { font: inherit; cursor: pointer; border-top: 0; border-left: 0; border-right: 0; }
button.tread[aria-expanded="true"] { outline: 2px solid var(--gold); outline-offset: 2px; }
.pasthint { font-size: 12px; margin: -6px 0 8px; } .pastrung { margin-bottom: 12px; } .pastrung[hidden] { display: none; }
.pname { font: 700 14px var(--body); color: var(--ink); background: none; border: 0; padding: 0; text-align: left; cursor: pointer;
  text-decoration: underline; text-decoration-color: var(--gold); text-decoration-thickness: 2px; text-underline-offset: 3px; min-height: 24px; }
"""
JS = """
document.querySelectorAll('.league').forEach(sec => sec.querySelectorAll('.tabs button').forEach(b => b.addEventListener('click', () => {
  sec.querySelectorAll('.tabs button').forEach(x => x.setAttribute('aria-selected', x === b ? 'true' : 'false'));
  sec.querySelector('.t-climb').hidden = b.dataset.t !== 'climb';
  sec.querySelector('.t-rec').hidden = b.dataset.t !== 'rec';
})));
// climbed rungs: tap one to show the bet it said, tap again to hide it
document.querySelectorAll('.league').forEach((sec) => sec.querySelectorAll('button.tread[data-past]').forEach((b) => b.addEventListener('click', () => {
  const open = b.getAttribute('aria-expanded') !== 'true';
  sec.querySelectorAll('button.tread[data-past]').forEach((x) => x.setAttribute('aria-expanded', open && x === b ? 'true' : 'false'));
  sec.querySelectorAll('.pastrung').forEach((c) => { c.hidden = !(open && c.dataset.n === b.dataset.past); });
  const c = sec.querySelector(`.pastrung[data-n="${b.dataset.past}"]`);
  if (open && c) c.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
})));
// Wait countdown (Thomas, 2026-12-27: "make it so there is a countdown and the message stays up until it has refreshed"):
// once Check results moves the ladder on, or Refresh chance starts a recheck, both buttons on that rung lock, the tapped one
// counts down from 3:00, the message stays put (also after a reload, via localStorage) and the page reloads itself as soon
// as the rebuilt Ladder is live (this league's open rung looks different), checked every 20 s after the first minute.
const WAIT_MS = 180000, GIVEUP_MS = 600000;
const wKey = (lg) => 'gg_ladder_wait_' + lg;
const openCard = (root, lg) => { const sec = root.querySelector(`.league[data-lg="${lg}"]`);
  return sec ? [...sec.querySelectorAll('.card')].find((c) => c.querySelector('.chkbtn')) : null; };
const rungSig = (root, lg) => { const c = openCard(root, lg); if (!c) return '';
  const h = c.querySelector('h2'), k = c.querySelector('.chkbtn:not(.rfbtn)'), r = c.querySelector('.rfbtn');
  return [h ? h.textContent : '', k ? k.dataset.chk : '', r ? r.dataset.at : ''].join('|'); };
const mmss = (ms) => { const s = Math.max(0, Math.ceil(ms / 1000)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
function ladWait(lg, st) {
  const card = openCard(document, lg); if (!card) return;
  const btns = [...card.querySelectorAll('.chkbtn')], mine = card.querySelector(st.kind === 'rf' ? '.rfbtn' : '.chkbtn:not(.rfbtn)');
  const msg = card.querySelector(st.kind === 'rf' ? '.rfmsg' : '.chkmsg'), label = mine ? mine.innerHTML : '';
  const verb = st.kind === 'rf' ? 'Rechecking' : 'Updating';
  btns.forEach((b) => { b.disabled = true; b.setAttribute('aria-busy', 'true'); });
  let stop = false;
  const tick = () => {
    if (stop) return;
    const gone = Date.now() - st.t, left = WAIT_MS - gone;
    if (gone > GIVEUP_MS) {
      stop = true; try { localStorage.removeItem(wKey(lg)); } catch (e) {}
      btns.forEach((b) => { b.disabled = false; b.setAttribute('aria-busy', 'false'); }); if (mine) mine.innerHTML = label;
      if (msg) { msg.textContent = 'This is taking longer than usual. Pull down to reload in a minute.'; msg.className = msg.className.split(' ')[0] + ' muted'; }
      return;
    }
    if (mine) mine.innerHTML = `<span class="ico">⏳</span> ${verb}… ${left > 0 ? mmss(left) : ''}`;
    if (msg) { msg.textContent = st.head + (left > 0 ? ` This page updates by itself in ${mmss(left)}.` : ' Almost done: this page reloads by itself in a moment.');
      msg.className = msg.className.split(' ')[0] + ' ' + (st.cls || 'ok'); }
    setTimeout(tick, 1000);
  };
  const poll = async () => {   // the rebuilt page shows a different open rung (new rung, or this rung's new "rechecked" time)
    if (stop) return;
    try {
      const h = await (await fetch(location.pathname + '?r=' + Date.now(), { cache: 'no-store' })).text();
      if (rungSig(new DOMParser().parseFromString(h, 'text/html'), lg) !== st.sig) {
        stop = true; try { localStorage.removeItem(wKey(lg)); } catch (e) {}
        if (msg) msg.textContent = 'Updated. Reloading…';
        location.reload(); return;
      }
    } catch (e) {}
    setTimeout(poll, 20000);
  };
  tick();
  setTimeout(poll, Math.max(0, st.t + 60000 - Date.now()));
}
function ladStart(lg, kind, head, cls) {
  const st = { t: Date.now(), sig: rungSig(document, lg), kind, head, cls };
  try { localStorage.setItem(wKey(lg), JSON.stringify(st)); } catch (e) {}
  ladWait(lg, st);
}
document.querySelectorAll('.league').forEach((sec) => {   // a wait started before a reload keeps counting down
  const lg = sec.dataset.lg; let st = null;
  try { st = JSON.parse(localStorage.getItem(wKey(lg)) || 'null'); } catch (e) {}
  if (!st) return;
  if (Date.now() - st.t < GIVEUP_MS && rungSig(document, lg) === st.sig) ladWait(lg, st);
  else try { localStorage.removeItem(wKey(lg)); } catch (e) {}
});
// Live progress bars (Thomas, 2026-12-30: "a progress bar so the user knows how many shots they have"): once the open rung's
// games start, each leg shows its stat so far against its line from ESPN (liveProgress / progHtml in head.html, free), and
// keeps updating every minute while a game is on.
async function ladProg(sec) {
  const k = sec.querySelector('.chkbtn:not(.rfbtn)'); if (!k || typeof liveProgress !== 'function') return 0;
  const card = k.closest('.card'), legs = JSON.parse(k.dataset.chk || '[]');
  const todayET = new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
  const due = legs.filter((l) => l[1] && l[1] <= todayET); if (!due.length) return 0;
  let pr; try { pr = await liveProgress(k.dataset.sport, due); } catch (e) { return 120000; }
  let on = false, any = false, soon = false;
  due.forEach((l) => { const el = card.querySelector(`.leg[data-key="${CSS.escape(l[0])}"]`); if (!el) return;
    const o = pr[l[0]], h = progHtml(l, o, (el.querySelector('[data-tm]') || {}).textContent), old = el.querySelector('.lprog');
    if (old) old.remove(); if (h) { el.insertAdjacentHTML('beforeend', h); any = true; }
    if (o && o.state === 'in') on = true; if (o && o.state === 'pre') soon = true; });
  let note = card.querySelector('.lpnote');
  if (!note) { note = document.createElement('p'); note.className = 'lpnote muted'; const ref = [...card.querySelectorAll('.leg')].pop();
    (ref || card.lastChild).insertAdjacentElement('afterend', note); }
  note.textContent = any ? `Live from ESPN · ${new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}${on ? ' · updates every minute' : ''}` : '';
  return on ? 60000 : soon ? 180000 : 0;   // live: every minute; starting later today: look again in 3 minutes
}
document.querySelectorAll('.league').forEach((sec) => {
  const run = async () => { const ms = await ladProg(sec); if (ms) setTimeout(() => { if (document.hidden) document.addEventListener('visibilitychange', run, { once: true }); else run(); }, ms); };
  run();
});
// Check results: grade the open rung's legs from ESPN right away (liveCheck in head.html, as the record pages' Refresh results)
document.querySelectorAll('.chkbtn:not(.rfbtn)').forEach((b) => b.addEventListener('click', async () => {
  if (b.getAttribute('aria-busy') === 'true' || typeof liveCheck !== 'function') return;
  b.setAttribute('aria-busy', 'true');
  const card = b.closest('.card'), msg = card.querySelector('.chkmsg'), legs = JSON.parse(b.dataset.chk), store = 'ladder-' + b.dataset.sport;
  const say = (t, c) => { msg.textContent = t; msg.className = 'chkmsg ' + (c || 'muted'); };
  try {
    await liveCheck(b.dataset.sport, { legs: legs.map((l) => l.slice()) }, say, store, true);
    const res = (liveLoad(store) || {}).res || {}, rs = legs.map((l) => res[l[0]]);
    legs.forEach((l, i) => { const el = card.querySelector(`.leg[data-key="${CSS.escape(l[0])}"] .lres`); const r = rs[i];
      if (el && r) el.innerHTML = r === 'win' ? '<span class="lw">✓</span>' : r === 'loss' ? '<span class="ll">✗</span>' : '<span class="lp">' + r + '</span>'; });
    const lost = rs.includes('loss'), won = rs.length && rs.every((r) => r === 'win' || r === 'push' || r === 'void');
    if (lost || won) {   // move the ladder on: the Worker starts the Ladder workflow, which grades, picks the next rung and commits
      say((lost ? 'This rung lost.' : 'This rung won!') + ' Moving the ladder on…', lost ? 'bad' : 'ok');
      const head = lost ? 'This rung lost. A new ladder starts at $10.' : 'This rung won! The next rung is on its way.';
      try {
        const r = await fetch((window.GG_ODDS_WORKER || '') + '/ladder-update', { cache: 'no-store' });
        const j = await r.json().catch(() => ({}));
        if (!r.ok || !j.ok) throw new Error(j.error || r.status);
        ladStart(b.dataset.sport.toUpperCase(), 'chk', head, lost ? 'bad' : 'ok');
        return;
      } catch (e) {
        console.log('ladder update', e && e.message);
        say((lost ? 'This rung lost. A new ladder starts at $10.' : 'This rung won!') + ' The ladder moves on at the next scheduled update (automatic update is not switched on yet).', lost ? 'bad' : 'ok');
      }
    }
  } catch (e) { console.log('ladder check failed', e && e.message); say('Could not reach ESPN. Check the connection and try again.', 'bad'); }
  b.setAttribute('aria-busy', 'false');
}));
// Refresh chance: the Worker starts the Ladder refresh workflow for this league; the page reloads once the rebuilt Ladder is live
document.querySelectorAll('.rfbtn').forEach((b) => b.addEventListener('click', async () => {
  if (b.getAttribute('aria-busy') === 'true') return;
  b.setAttribute('aria-busy', 'true');
  const msg = b.nextElementSibling, lg = b.dataset.lg;
  const say = (t, c) => { msg.textContent = t; msg.className = 'rfmsg ' + (c || 'muted'); };
  say('Asking for a recheck…');
  try {
    const r = await fetch((window.GG_ODDS_WORKER || '') + '/ladder-refresh/' + lg, { cache: 'no-store' });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.ok) throw new Error(j.error || r.status);
    ladStart(lg.toUpperCase(), 'rf', j.note ? 'A recheck of this rung is already running.' : 'Rechecking odds, injuries and the AI read.');
  } catch (e) {
    console.log('ladder refresh', e && e.message);
    const m = String(e && e.message || '');
    say(m.length > 12 ? m : 'Could not start the recheck. Try again in a minute.', 'bad');
    b.setAttribute('aria-busy', 'false');
  }
}));
// player card: the leg's player, from his game log (cols/rows as multi.py builds them), on the sport pages' card (player.js)
(function () {
  const PL = JSON.parse((document.getElementById('lad-players') || {}).textContent || '{}');
  const num = (v) => (v == null || v === '' || isNaN(+v) ? null : +v);
  function card(b) {
    const P = PL[b.dataset.pk], st = JSON.parse(b.dataset.st), sport = b.dataset.sport;
    if (!P || !window.GGP) return;
    const nfl = sport === 'NFL', parts = (P.sub || '').split(' · '), pos = parts[0] || '', team = parts[1] || '';
    const rows = nfl ? P.rows.slice() : P.rows.slice().reverse();   // oldest first (NBA/NHL logs are newest first)
    const markets = P.cols.map((c, i) => i < 2 ? null : ({ key: String(i), label: c, unit: c.toLowerCase(), step: 1,
      games: rows.map((r) => ({ lbl: String(r[1]).replace(/^(vs|@) /, ''), key: String(r[0]), v: num(r[i]) })) }))
      .filter((m) => m && m.games.some((g) => g.v != null));
    const pid = b.dataset.pk.split('|')[1];
    GGP.open({
      sport: sport.toLowerCase(), name: P.name, team, pos, sub: `${sport} · ${P.sub}`,
      markets, cur: String(st.col != null ? st.col : (markets[0] || {}).key), line: st.line, side: st.side || 'Over', book: '',
      table: { cols: P.cols.map((c) => [c, null]), rows: nfl ? P.rows.slice().reverse() : P.rows },
      allLbl: nfl ? 'Season' : `Last ${rows.length}`, spray: team ? { id: pid, team } : null,
      foot: `Bars: his ${nfl ? 'games this season' : 'last ' + rows.length + ' games'}; green = that game would have hit ${b.dataset.label}. Past games show his range, not a forecast.`,
    });
  }
  document.querySelectorAll('.pname').forEach((b) => b.addEventListener('click', () => card(b)));
})();
(function () {
  const show = lg => {
    document.querySelectorAll('.lg').forEach(x => x.setAttribute('aria-pressed', x.dataset.lg === lg ? 'true' : 'false'));
    document.querySelectorAll('.league').forEach(x => { x.hidden = x.dataset.lg !== lg; });
    try { localStorage.setItem('gg_ladder_lg', lg); } catch (e) {}
  };
  document.querySelectorAll('.lg').forEach(b => b.addEventListener('click', () => { show(b.dataset.lg); history.replaceState(null, '', '#' + b.dataset.lg.toLowerCase()); }));
  const h = (location.hash || '').slice(1).toUpperCase();
  let s = null; try { s = localStorage.getItem('gg_ladder_lg'); } catch (e) {}
  const pick = ['NFL', 'NBA', 'NHL'].includes(h) ? h : ['NFL', 'NBA', 'NHL'].includes(s) ? s : null;
  if (pick) show(pick);
})();
"""


def build(now=None, cands_fn=None, results=None):
    import bank
    now = now or _now()
    S = step(load(), now, cands_fn, results)
    save(S)
    B = os.path.join(ROOT, 'board')
    head = open(os.path.join(B, 'head.html')).read().replace('<title>Player Props Board</title>', '<title>Ladder Challenge</title>')
    doc = ('<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n'
           '<meta name="robots" content="noindex, nofollow">\n' + bank.APP_HEAD + head + bank.SPORT_CSS + '\n<style>' + CSS + '</style>\n</head>\n<body>\n'
           + bank.nav('bank') + page(S, now) + '\n<script>' + JS + '</script>\n</body>\n</html>\n')
    os.makedirs(SITE, exist_ok=True)
    open(os.path.join(SITE, 'bank.html'), 'w').write(doc)
    print('Ladder: ' + '; '.join(f"{sp} {_lg_tag(S['leagues'][sp])}" for sp in SPORTS) + ' -> board/site/bank.html')
    return S


def safe_build(now=None):
    try:
        return build(now)
    except Exception as e:
        import traceback; traceback.print_exc(); print('Ladder skipped:', e)
