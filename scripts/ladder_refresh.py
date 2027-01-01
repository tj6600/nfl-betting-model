"""Ladder Refresh button (Thomas, 2026-12-16: "Add a refresh button for the ladder so the user can ask you to recheck
probabilities on the chosen leg to ensure the freshest information is being used, add it for all three ladders").

Rechecks the open rung of one league's ladder (NFL, NBA or NHL) without re-picking it:
  1. odds: pulls only that rung's markets for its game(s) at Fanatics, DraftKings and FanDuel (about 1-2 Odds API credits a
     game; free when the live-odds Worker pulled the game in the last 10 minutes, or this rung was refreshed in the last 10
     minutes). Stops at DAILY_CAP credits a day (all three ladders together) and when the account is under FLOOR credits.
  2. injuries: ESPN's injury report (free).
  3. AI read: one short Claude read of the rung's player(s) (airead.py's prompt and budget; skipped without GOONER_AI_KEY).
     Shadow mode, like the boards: the note is shown, the chance is not changed by it.
  4. chance: the board's chance moved by the books' new price the way each board blends model and book (NBA props 100% book,
     NHL props and NFL 50/50), so a price that got shorter raises the chance and a longer one lowers it.
The rung is re-picked only when a leg is void: its player is Out/Doubtful, or no book offers that bet any more (line moved or
pulled). Then the next-likeliest rung is picked from the boards (that player's legs left out) and refreshed the same way.

Rivals (Thomas, 2027-01-01: "the refresh chance should also pull all the legs again so it can truly be the newest info"):
  5. the RIVALS next-best picks on the board (no leg shared with the rung or each other) are re-priced the same way, one pull
     per game for the markets they need (about 5-10 credits a tap). The best pick among the rung and those fresh legs wins:
     the rung switches only if that pick is SWITCH_MIN (1 point) likelier at today's prices, never a rung set by hand
     (manual) and never inside FREEZE_MIN (2 hours) of the rung's first game, the same rule the page builds use.

Usage: python scripts/ladder_refresh.py NFL|NBA|NHL [--reapply FILE] [--out FILE] [--odds FILE (tests: saved odds, no pull)]
Exit 0 = ladder changed (commit it), 2 = nothing to refresh.
"""
import os, sys, json, math, re, statistics, datetime as dt, urllib.request, urllib.parse

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
import ladder as LD  # noqa: E402
import books as BK  # noqa: E402

SPORT_KEY = {'NFL': 'americanfootball_nfl', 'NBA': 'basketball_nba', 'NHL': 'icehockey_nhl'}
WORKER_SPORT = {'NFL': 'nfl', 'NHL': 'nhl'}     # the live-odds Worker keeps NFL and NHL games (free reuse)
BOOKS = {'fanatics': 'Fanatics', 'draftkings': 'DraftKings', 'fanduel': 'FanDuel'}
DAILY_CAP = int(os.environ.get('LADDER_REFRESH_CAP', 75))   # credits a day, all three ladders
RIVALS = int(os.environ.get('LADDER_REFRESH_RIVALS', 5))    # next-best picks re-priced with the rung
FLOOR = 1500                                                # never pull below this (the scheduled runs keep theirs)
FRESH_MIN = 10                                              # a refresh this recent is reused (0 credits)
VOID = ('Out', 'Doubtful', 'Injured Reserve', 'Suspension')
WARN = ('Questionable', 'Day-To-Day', 'Probable')
LOGF = os.path.join(LD.LOG, 'refresh_log.json')
TEAMS = {}


def _now(): return dt.datetime.now(dt.timezone.utc)
def imp(a): return 1 / LD.dec(a)
def fmt(a): return f'{a:+d}' if a > 0 else str(a)


def _log():
    try: return json.load(open(LOGF))
    except Exception: return {'spent': {}, 'last': {}}


def _day(): return _now().astimezone(__import__('zoneinfo').ZoneInfo('America/New_York')).date().isoformat()


# ---------------- what each leg is
def who(L):
    lab = re.sub(r'\s+anytime TD$', '', L['label'])
    m = re.match(r'^(.*?)\s(?:Over|Under|[\d.]+\+)', lab)
    return (m.group(1) if m else lab).strip()


def spec(L):
    """(markets, side, line) the leg is priced on at the books."""
    st = L.get('st') or {}
    lab = L['label']
    line, side = st.get('line'), st.get('side')
    if line is None:
        m = re.search(r'(\d+)\+', lab)
        if m: line, side = int(m.group(1)) - 0.5, 'Over'
        m = re.search(r'\b(Over|Under) ([\d.]+)', lab)
        if m: side, line = m.group(1), float(m.group(2))
    sp, kind = L['sport'], L['kind']
    if sp == 'NFL':
        if kind == 'TD': return ['player_anytime_td'], 'Yes', None
        base = ('player_pass_yds' if 'pass yds' in lab else 'player_rush_yds' if 'rush yds' in lab
                else 'player_reception_yds' if 'rec yds' in lab else 'player_receptions' if 'reception' in lab else None)
        if not base: return [], side, line
        return [base, base + '_alternate'], side, line
    if sp == 'NHL':
        base = 'player_total_saves' if 'save' in kind.lower() else 'player_shots_on_goal'
        return [base, base + '_alternate'], side, line
    stat = (re.search(r'-(pts|reb|ast|fg3m)-', L['id']) or [None, 'pts'])[1]
    base = {'pts': 'player_points', 'reb': 'player_rebounds', 'ast': 'player_assists', 'fg3m': 'player_threes'}[stat]
    return ([base + '_alternate'] if kind.startswith('Alt') else [base, base + '_alternate']), side, line


def board_leg(L):
    """The leg as the board priced it: (book chance, model weight)."""
    import bank
    page, tag = {'NFL': ('index.html', 'td-data'), 'NBA': ('nba.html', 'nba-data'), 'NHL': ('nhl.html', 'nhl-data')}[L['sport']]
    D = bank._data(page, tag) or {}
    b = next((x for x in D.get('legs', []) if x.get('oid', x['id']) == L['id']), None)
    pb = None if b is None else b.get('book_p') if L['sport'] == 'NFL' else b.get('pb')
    if L['sport'] == 'NBA': w = 0.0                          # nba_board.MODEL_W_PROP
    elif L['sport'] == 'NHL': w = float((D.get('weights') or {}).get(L['kind'], 0.5))
    else: w = 0.5 * min(1.0, max(0.4, ((pb or 0.5) - 0.03) / 0.22))   # td_board.py's blend
    return pb, w, D


# ---------------- odds
def _get(url):
    req = urllib.request.Request(url, headers={'User-Agent': 'betting-model-ladder'})
    with urllib.request.urlopen(req, timeout=30) as r:
        return json.loads(r.read()), r.headers


def event_id(L, D):
    eid = (D.get('events') or {}).get(L['game'])
    if eid: return eid
    key = os.environ.get('ODDS_API_KEY')
    if not key: return None
    if L['sport'] == 'NBA':
        from nbamodel.data import NAMES
    elif L['sport'] == 'NHL':
        from nhlmodel.odds import NAMES
    else:
        from nflmodel.odds import TEAMS as NAMES
    away, home = L['game'].split(' @ ')
    ev, _ = _get(f"https://api.the-odds-api.com/v4/sports/{SPORT_KEY[L['sport']]}/events?apiKey={key}")   # free
    st = LD._t(L['start'])
    best = None
    for e in ev:
        if NAMES.get(e['home_team']) == home and NAMES.get(e['away_team']) == away:
            d = abs((LD._t(e['commence_time']) - st).total_seconds()) if st else 0
            if best is None or d < best[0]: best = (d, e['id'])
    return best[1] if best and best[0] < 6 * 3600 else None


def pull(L, eid, mkts, log, saved_odds=None):
    """(odds JSON, credits used, how) or (None, 0, why)."""
    if saved_odds is not None: return saved_odds, 0, 'saved odds (test)'
    if L['sport'] in WORKER_SPORT:
        from livecache import saved
        d = saved(WORKER_SPORT[L['sport']], eid, mkts, max_minutes=FRESH_MIN)
        if d: return d, 0, 'the board\'s Refresh odds pull (free)'
    key = os.environ.get('ODDS_API_KEY')
    if not key: return None, 0, 'no odds key here'
    spent = log['spent'].get(_day(), 0)
    if spent + len(mkts) > DAILY_CAP: return None, 0, f'today\'s ladder-refresh credits are used up ({spent} of {DAILY_CAP})'
    if log.get('remaining') is not None and log['remaining'] < FLOOR: return None, 0, f'the odds account is down to {log["remaining"]} credits'
    q = urllib.parse.urlencode(dict(apiKey=key, bookmakers=','.join(BOOKS), markets=','.join(mkts), oddsFormat='american',
                                    dateFormat='iso', includeLinks='true', includeSids='true'))
    try:
        d, h = _get(f"https://api.the-odds-api.com/v4/sports/{SPORT_KEY[L['sport']]}/events/{eid}/odds?{q}")
    except urllib.error.HTTPError as e:
        used = int(e.headers.get('x-requests-last') or 0)
        log['spent'][_day()] = spent + used
        return None, used, 'the odds service no longer lists this game' if e.code == 404 else f'the odds service said {e.code}'
    used = int(h.get('x-requests-last') or len(mkts))
    log['spent'][_day()] = spent + used
    if h.get('x-requests-remaining'): log['remaining'] = int(float(h['x-requests-remaining']))
    return d, used, f'{used} credit{"s" if used != 1 else ""}'


def offers_of(L, odds):
    """{book: (price, outcome)} for this exact bet; plus whether the player is listed at all and whether the market is up."""
    import airead as AI
    mkts, side, line = spec(L)
    k = AI.key(who(L))
    out, listed, market_up = {}, False, False
    for b in odds.get('bookmakers', []):
        bk = BOOKS.get(b['key'])
        if not bk: continue
        for m in b.get('markets', []):
            if m['key'] not in mkts: continue
            for o in m.get('outcomes', []):
                market_up = True
                if AI.key(o.get('description', '')) != k: continue
                listed = True
                if o.get('name') != side: continue
                if line is not None and (o.get('point') is None or abs(float(o['point']) - float(line)) > 1e-6): continue
                cur = out.get(bk)
                if cur is None or LD.dec(o['price']) > LD.dec(cur[0]): out[bk] = (int(o['price']), o)
    return out, listed, market_up


def ids_of(bk, o):
    link, sid = o.get('link'), o.get('sid')
    if bk == 'Fanatics': return dict(fx=BK.fx(link))
    if bk == 'FanDuel': return dict(fd=BK.fd(link))
    return dict(sid=sid if isinstance(sid, str) and sid else None)


# ---------------- injuries + AI read
def injuries(sport):
    import airead as AI
    return AI.espn_injuries(sport.lower())


def status_of(L, inj):
    import airead as AI
    k = AI.key(who(L))
    for rows in inj.values():
        for r in rows:
            if AI.key(r.get('name') or '') == k: return r
    return None


ESPN = {'NFL': {'WAS': 'WSH', 'LA': 'LAR'}, 'NHL': {'NJD': 'NJ', 'TBL': 'TB', 'LAK': 'LA', 'SJS': 'SJ'}, 'NBA': {'UTA': 'UTAH'}}
AI_STAT = {'NBA': ['minutes'], 'NHL': ['shots', 'toi', 'saves']}


def ai_stats(L):
    if L['sport'] != 'NFL': return AI_STAT[L['sport']]
    lab = L['label']
    return ['carries'] if 'rush' in lab else ['targets'] if ('rec' in lab) else ['carries', 'targets'] if L['kind'] == 'TD' else []


def ai_read(R, sport, inj):
    """One Claude read of the rung's players. Returns {leg id: note} and the game note; {} when off or over budget."""
    import airead as AI, multi as MU
    s = sport.lower()
    if not AI.available(): return {}, '', 'off (no AI key)'
    if AI.spent(s) >= AI.WEEKLY_USD[s]: return {}, '', f'skipped: this week\'s ${AI.WEEKLY_USD[s]:.0f} {sport} AI budget is used'
    parts = [f'# {sport} ladder bet, read just before it is placed. Only the players below matter; adjust no one else.']
    for L in R['legs']:
        parts.append(f"\n## {who(L)}: {L['label']} ({L['game']}, starts {LD._et(L['start'], '%a %b %-d %-I:%M %p')} ET)")
        parts.append(f"Our chance {L['p'] * 100:.0f}% at {fmt(L['price'])} ({L['book']}).")
        P = MU.PLAYERS.get((L.get('st') or {}).get('pk'))
        if P:
            rows = P['rows'][-6:] if sport == 'NFL' else P['rows'][:6]
            parts.append('Recent games (' + ', '.join(P['cols']) + '):\n' + '\n'.join(' | '.join(str(x) for x in r) for r in rows))
        for t in L['game'].split(' @ '):
            et = ESPN[sport].get(t, t)
            parts.append(AI.block(f'{t} injury report (ESPN)', AI.injuries_text(inj, et, ('QB', 'RB', 'WR', 'TE', 'FB') if sport == 'NFL' else None)))
            parts.append(AI.block(f'{t} news, last 3 days (ESPN)', [f'- {x}' for x in AI.espn_news(s, et, days=3, n=6)]))
            if sport == 'NFL':
                dc = AI.espn_depth_nfl(et)
                parts.append(AI.block(f'{t} depth chart (ESPN)', [f'{p}: ' + ', '.join(n) for p, n in dc.items()]))
    try:
        res, call = AI._ask(s, '\n'.join(parts))
    except Exception as e:
        return {}, '', f'skipped ({type(e).__name__})'
    adj = AI._clean(s, res.get('adjustments', []), [])
    # saved where airead.spent() counts it, so the weekly AI budget covers these reads too
    f = os.path.join(AI.DIR, f'{s}_ladder.json')
    try: S = json.load(open(f))
    except Exception: S = {'games': {}}
    S['games'][f"rung {R['n']} {call['at']}"] = dict(at=call['at'], model=call['model'], note=str(res.get('game_note', ''))[:400], adj=adj, calls=[call])
    os.makedirs(AI.DIR, exist_ok=True); json.dump(S, open(f, 'w'), indent=1)
    notes = {}
    for L in R['legs']:
        k = AI.key(who(L))
        a = next((a for a in adj if a['stat'] in ai_stats(L) and (a['k'] == k or (len(k) > 6 and a['k'] and (a['k'] in k or k in a['k'])))), None)
        notes[L['id']] = AI.note_of(a) if a else 'no change for him'
    return notes, str(res.get('game_note', ''))[:300], f"${call['usd']:.2f}"


# ---------------- the refresh
def new_p(L, of, pb, w):
    """The leg's chance moved by the books' new price, the way its board blends model and book."""
    old = [v for v in (L.get('offers') or {L['book']: L['price']}).values() if v is not None] or [L['price']]
    oi, ni = statistics.median(imp(a) for a in old), statistics.median(imp(a) for a, _ in of.values())
    pb0 = pb if pb else oi / 1.045
    pb1 = min(0.995, max(0.005, pb0 * ni / oi))
    return min(0.99, max(0.01, L['p'] + (1 - w) * (pb1 - pb0)))


def lkey(L): return (L['sport'], L['day'], L['id'])


def rivals(C, now, R, k=RIVALS):
    """The k next-best rungs on the board, none sharing a leg with the rung or an earlier rival."""
    used, out = {lkey(L) for L in R['legs']}, []
    for _ in range(k):
        ls = LD.pick([c for c in C if lkey(c) not in used], now)
        if not ls: break
        out.append(ls); used |= {lkey(L) for L in ls}
    return out


def recheck_rivals(R, lad, sport, log, now, saved_odds=None):
    """Re-price the rivals' legs (one pull a game), then switch the rung if the best fresh pick is SWITCH_MIN likelier.
    Returns the summary shown on the page."""
    C = [c for c in LD.candidates(now) if c['sport'] == sport and not c.get('projected')]
    rv = rivals(C, now, R)
    legs = {lkey(L): L for ls in rv for L in ls}
    games, fresh, drop, credits, held = {}, {}, set(), 0, 0
    for L in legs.values(): games.setdefault(L['game'], []).append(L)
    for g, ls in games.items():
        mkts = sorted({m for L in ls for m in spec(L)[0]})
        if not mkts: continue
        D = board_leg(ls[0])[2]
        eid = 'test' if saved_odds is not None else event_id(ls[0], D)
        if not eid: continue
        odds, used, how = pull(ls[0], eid, mkts, log, saved_odds)
        credits += used
        if odds is None: held += len(ls); continue
        for L in ls:
            of, listed, up = offers_of(L, odds)
            if not of:
                if up: drop.add(lkey(L))
                continue
            pb, w, _ = board_leg(L)
            fresh[lkey(L)] = (of, new_p(L, of, pb, w))
    for L in R['legs']:   # the rung's legs as refresh_rung just re-priced them
        fresh[lkey(L)] = ({b: (v, None) for b, v in (L.get('offers') or {L['book']: L['price']}).items() if v is not None}, L['p'])
    pool = []
    for c in C:
        k = lkey(c)
        if k not in fresh or k in drop: continue
        of, p = fresh[k]
        if c['book'] not in of: continue
        c = dict(c, price=of[c['book']][0], p=round(p, 4), offers={b: v[0] for b, v in of.items()})
        o = of[c['book']][1]
        if o is not None:
            for x in ('fx', 'sid', 'fd'): c[x] = None
            c.update(ids_of(c['book'], o))
        pool.append(c)
    for L in R['legs']:   # the rung itself is always in the pool at its book
        if not any(lkey(c) == lkey(L) and c['book'] == L['book'] for c in pool): pool.append(dict(L, who=who(L)))
    best = LD.pick(pool, now)
    out = dict(n=len(rv), credits=credits, held=held, switched=False)
    if not best: return out
    bp = math.prod(L['p'] for L in best)
    out['best'] = dict(labels=[L['label'] for L in best], p=round(bp, 4), book=best[0]['book'],
                       ret=round(math.prod(LD.dec(L['price']) for L in best), 4))
    same = sorted(lkey(L) for L in best) == sorted(lkey(L) for L in R['legs'])
    soon = min(LD._t(L['start']) for L in R['legs']) - dt.timedelta(minutes=LD.FREEZE_MIN) <= now
    if same or bp < R['p'] + LD.SWITCH_MIN: return out
    if R.get('manual'): out['kept'] = 'you set this rung by hand'; return out
    if soon: out['kept'] = 'its first game starts within 2 hours'; return out
    N = LD._rung_from(best, R['n'], lad['balance'], now.strftime('%Y-%m-%dT%H:%MZ'))
    N['was'] = dict(labels=[L['label'] for L in R['legs']], book=R['book'], p=R['p'], picked=R['picked'])
    lad['rungs'][-1] = N
    out['switched'] = True
    return out


def refresh_rung(R, sport, log, inj, saved_odds=None):
    """Re-price the rung in place. Returns (void player names, info dict)."""
    info = dict(at=_now().strftime('%Y-%m-%dT%H:%MZ'), was=dict(p=R['p'], ret=R['ret'], book=R['book'],
                prices=[L['price'] for L in R['legs']]), legs=[], credits=0)
    void, per = [], []
    for L in R['legs']:
        li = dict(who=who(L))
        r = status_of(L, inj)
        if r and r.get('status') in VOID:
            void.append(who(L)); li['inj'] = f"{r['status']} ({r.get('note', '')[:120]})"; info['legs'].append(li); per.append(None); continue
        if r and r.get('status') in WARN: li['inj'] = f"{r['status']}: {r.get('note', '')[:160]}"
        pb, w, D = board_leg(L)
        mkts, _, _ = spec(L)
        eid = ('test' if saved_odds is not None else event_id(L, D)) if mkts else None
        if not eid:
            li['odds'] = 'could not find the game at the odds service; price not rechecked'; info['legs'].append(li); per.append(None); continue
        odds, used, how = pull(L, eid, mkts, log, saved_odds)
        info['credits'] += used
        if odds is None:
            li['odds'] = f'price not rechecked: {how}'; info['legs'].append(li); per.append(None); continue
        li['odds'] = how
        of, listed, up = offers_of(L, odds)
        if not of:
            if up:   # the books have this market up but not this bet: the line moved or the player was taken down
                void.append(who(L)); li['odds'] = ('no book offers this line any more' if listed else 'the books took his bets down'); info['legs'].append(li); per.append(None); continue
            li['odds'] = 'the books have no lines up for this right now; price not rechecked'; info['legs'].append(li); per.append(None); continue
        newp = new_p(L, of, pb, w)
        li.update(p0=L['p'], p1=round(newp, 4))
        per.append((L, of, newp)); info['legs'].append(li)
    if void: return void, info
    # one book for the whole rung: the one that pays most among those offering every re-priced leg
    live = [x for x in per if x]
    books = set.intersection(*[set(of) for _, of, _ in live]) if live else set()
    if live and not books: return [who(L) for L, _, _ in live], dict(info, why='no one book offers every leg now')
    bk = max(books, key=lambda b: math.prod(LD.dec(of[b][0]) for _, of, _ in live)) if live else R['book']
    for L, of, newp in live:
        price, o = of[bk]
        L.update(price=price, book=bk, p=round(newp, 4), offers={b: v[0] for b, v in of.items()})
        for k in ('fx', 'sid', 'fd'): L[k] = None
        L.update(ids_of(bk, o))
    R.update(book=bk, p=round(math.prod(L['p'] for L in R['legs']), 4), ret=round(math.prod(LD.dec(L['price']) for L in R['legs']), 4))
    return [], info


def open_rung(S, sport):
    lad = S['leagues'][sport]['ladders'][-1] if S['leagues'][sport]['ladders'] else None
    R = lad['rungs'][-1] if lad and lad['rungs'] and lad['rungs'][-1]['status'] in ('projected', 'ready') else None
    return lad, R


def run(sport, saved_odds=None):
    now = _now()
    S = LD.load()
    lad, R = open_rung(S, sport)
    if not R: print(f'{sport}: no open rung to refresh (placed, settled or none).'); return S, 2
    if min(LD._t(L['start']) for L in R['legs']) <= now: print(f'{sport}: the rung\'s game has started.'); return S, 2
    log = _log()
    last = R.get('refresh') or {}
    if last.get('at') and (now - LD._t(last['at'].replace('Z', '+00:00'))).total_seconds() < FRESH_MIN * 60 and saved_odds is None:
        print(f"{sport}: refreshed at {last['at']}, under {FRESH_MIN} minutes ago; nothing new to pull."); return S, 2
    LD.candidates(now)   # the boards' legs and player logs (multi.PLAYERS, for the AI read)
    inj = injuries(sport)
    out, gone, credits = [], [], 0
    for attempt in range(3):   # a void leg: re-pick (that player left out) and refresh the new rung, at most twice
        if R['status'] == 'projected':
            void = [who(L) for L in R['legs'] if (status_of(L, inj) or {}).get('status') in VOID]
            info = dict(at=now.strftime('%Y-%m-%dT%H:%MZ'), was=dict(p=R['p'], ret=R['ret'], book=R['book'], prices=[L['price'] for L in R['legs']]),
                        legs=[dict(who=who(L), odds='projected: no lines posted yet') for L in R['legs']], credits=0)
        else:
            void, info = refresh_rung(R, sport, log, inj, saved_odds)
        credits += info.get('credits', 0)
        if not void: break
        gone += void
        print(f'{sport}: void leg(s) {void} ({info}); re-picking')
        lad['rungs'].pop()
        skip = set(gone)
        LD.step1(S['leagues'][sport], now, lambda t: [c for c in LD.candidates(t) if c['sport'] == sport and c.get('who') not in skip and who(c) not in skip], {})
        lad, R = open_rung(S, sport)
        if not R: break
        info = dict(at=now.strftime('%Y-%m-%dT%H:%MZ'), was=dict(p=R['p'], ret=R['ret'], book=R['book'], prices=[L['price'] for L in R['legs']]),
                    legs=[dict(who=who(L), odds='new pick from the board; tap Refresh again to recheck it') for L in R['legs']], credits=0)
    rv = None
    if R and R['status'] == 'ready' and not gone and RIVALS:
        rv = recheck_rivals(R, lad, sport, log, now, saved_odds)
        credits += rv['credits']
        if rv['switched']:
            old = R
            lad, R = open_rung(S, sport)
            info = dict(at=now.strftime('%Y-%m-%dT%H:%MZ'), was=dict(p=old['p'], ret=old['ret'], book=old['book'], prices=[L['price'] for L in old['legs']]),
                        legs=[dict(who=who(L), odds='re-priced just now with the other picks') for L in R['legs']], credits=0)
    if R:
        notes, gnote, cost = ai_read(R, sport, inj) if R['status'] == 'ready' else ({}, '', 'not for projected picks')
        for li, L in zip(info['legs'], R['legs']):
            li['ai'] = notes.get(L['id']) or cost
        info.update(credits=credits, ai_cost=cost, game_note=gnote, repicked=gone)
        if rv is not None: info['rivals'] = rv
        R['refresh'] = info
        print(json.dumps(info, indent=1))
    json.dump(log, open(LOGF, 'w'), indent=1)
    LD.save(S)
    return S, 0


def reapply(sport, f):
    """After another run pushed first: put this refresh's rung back on the fresh state (no new pull)."""
    mine = json.load(open(f))
    S = LD.load()
    lad, R = open_rung(S, sport)
    ml = mine['leagues'][sport]['ladders'][-1]
    if lad and lad['id'] == ml['id'] and lad['status'] == 'live' and ml['rungs']:
        lad['rungs'] = ml['rungs']
        LD.save(S)


if __name__ == '__main__':
    import argparse
    ap = argparse.ArgumentParser()
    ap.add_argument('league', choices=LD.SPORTS)
    ap.add_argument('--reapply')
    ap.add_argument('--odds')
    a = ap.parse_args()
    if a.reapply:
        reapply(a.league, a.reapply); LD.build(); sys.exit(0)
    S, rc = run(a.league, json.load(open(a.odds)) if a.odds else None)
    if rc == 0: LD.build()
    sys.exit(rc)
