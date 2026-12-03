"""Multi-sport parlays (Thomas, 2026-11-24): one parlay across NFL, NBA and NHL, built like each sport's own "Most likely to hit"
parlays, with a choice of sports: all three, or any two.

Each sport's legs are the ones its own builder calls likely, with the same rules, from the built board pages (no odds credits):
  NFL  parlays.nfl_pools 'likely' plus its 70%+ alt rungs (Fanatics prices; DraftKings where Fanatics has none)
  NBA  parlays.nba_likely (book chances: alt rungs 60%+ at -400 or longer, moneylines and main-line Overs 55%+ at -200)
  NHL  the page's Most likely pool (55%+, -200 or longer, normal juice or a winner pick, no flags) plus its 70%+ alt rungs
The page (board/multi_app.js) builds the slips: every chosen sport gets at least one leg, the rest go to the likeliest legs
left, one leg per game and per player, and the suggestions never share a leg. Legs from different games are close to
independent, so a slip's chance is its legs' chances multiplied.
  python -c "import multi; multi.build()"      # also run with Bank Builder after every board build
"""
import json, os
from timefmt import tf
import bank as BANK

ROOT = os.path.dirname(os.path.abspath(__file__))
SITE = os.path.join(ROOT, 'board', 'site')
BOOKS = ('Fanatics', 'DraftKings')


def _offers(L):
    of = {b: int(v) for b, v in (L.get('offers') or {}).items() if b in BOOKS and v is not None}
    if not of and L.get('price') is not None: of[L.get('book') or 'DraftKings'] = int(L['price'])
    return of


def legs():
    import parlays as PZ
    out = []
    D = BANK._data('index.html', 'td-data')
    if D:
        st = D.get('starts') or {}
        logs = D.get('logs') or {}
        pools = PZ.nfl_pools(D['legs'], 'Fanatics'); dk = PZ.nfl_pools(D['legs'], 'DraftKings')
        seen = set()
        for L in pools['likely'] + pools['_alt_first'] + dk['likely'] + dk['_alt_first']:
            if L['id'] in seen: continue
            seen.add(L['id'])
            day = f"{D['season']}_wk{int(L.get('wk') or D['week']):02d}"   # the grader's key (a carried-over game is last week's bet)
            out.append(dict(sport='NFL', id=L['id'], day=day, gid=L.get('oid', L['id']), label=PZ._name(L), game=L['game'], start=st.get(L['game']), p=L['p'], offers=_offers(L),
                            who='' if L['kind'] == 'Game' else 'nfl|' + str(L.get('who')), win=L['kind'] == 'Game' and not str(L.get('key', '')).endswith('-total'),
                            kind=L['kind'], ids=_ids(L), st=_nfl_stat(L, logs)))
    for sport, page, tag in [('NBA', 'nba.html', 'nba-data'), ('NHL', 'nhl.html', 'nhl-data')]:
        D = BANK._data(page, tag)
        if not D: continue
        st = {g['game']: g.get('start') for g in D.get('games', [])}
        if sport == 'NBA': ok = PZ.nba_likely
        else:
            ok = lambda L: not L.get('flags') and L.get('price') is not None and not PZ.nhl_main_over(L) and (
                (L.get('alt') and L['p'] >= 0.7 and L['edge'] >= -3 and L['price'] >= -500)
                or ((L['edge'] >= -3 or L.get('pick')) and L['p'] >= 0.55 and L['price'] >= -200))
        seen = set()
        for L in D['legs']:
            if L.get('price') is None or not ok(L): continue
            k = (L['label'], L['price'])   # the NBA board can list one alt rung twice
            if k in seen: continue
            seen.add(k)
            out.append(dict(sport=sport, id=L['id'], day=D.get('day'), gid=L['id'], label=L['label'], game=L['game'], start=st.get(L['game']), p=L['p'], offers=_offers(L),
                            who=f"{sport.lower()}|{L['pid']}" if L.get('pid') and L.get('kind') not in ('Moneyline', 'Spread', 'Total', 'Puck line') else '',
                            win=L.get('market') in ('moneyline', 'spread', 'puckline'), kind=L.get('kind'), ids=_ids(L), st=_stat(sport, L, D)))
    return sorted([L for L in out if L['offers'] and L['start']], key=lambda L: -L['p'])


# ---- player stats in the slip (Thomas, 2026-11-24: tap a player to see his games) ----
# Each player leg carries st = {pk, col, line, side}: the player's log in PLAYERS[pk] (name, sub, cols, rows), the column the leg
# is graded on, and its line (an alt "7+" rung is Over 6.5). Betslip links: ids = {Fanatics: event:market:selection, DraftKings: sid}.
PLAYERS = {}


def _ids(L):
    ids = dict(L.get('ids') or {})
    if L.get('fx'): ids.setdefault('Fanatics', L['fx'])
    if L.get('sid'): ids.setdefault('DraftKings', L['sid'])
    return {b: ids[b] for b in BOOKS if ids.get(b)}


NBA_COLS = [('min', 'Min'), ('pts', 'Pts'), ('reb', 'Reb'), ('ast', 'Ast'), ('fg3m', '3PM'), ('pra', 'PRA')]


def _stat(sport, L, D):
    if not L.get('pid') or L.get('market') in ('moneyline', 'spread', 'puckline', 'total'): return None
    pk = f'{sport}|{L["pid"]}'
    if pk not in PLAYERS:
        if sport == 'NBA':
            P = next((x for x in D.get('players', []) if x['id'] == L['pid']), None)
            if not P: return None
            PLAYERS[pk] = dict(name=P['name'], sub=f"{P.get('pos', '')} · {P['team']} · {P.get('mpg', '')} min a game", cols=['Date', 'Opp'] + [c for _, c in NBA_COLS],
                               rows=[[g['d'].replace('-', '/'), g['o']] + [g.get('m' if k == 'min' else k) for k, _ in NBA_COLS] for g in P.get('log', [])])
        else:
            G = next((x for x in D.get('goalies', []) if x['id'] == L['pid']), None)
            if G:
                PLAYERS[pk] = dict(name=G['name'], sub=f"G · {G['team']}{'' if G.get('confirmed') else ' · not confirmed to start'}", cols=['Date', 'Opp', 'Shots against', 'Saves', 'Save %'],
                                   rows=[[g['d'].replace('-', '/'), g['o'], g.get('sa'), g.get('sv'), f"{g['pct']:.3f}" if g.get('pct') is not None else None] for g in G.get('log', [])])
            else:
                P = next((x for x in D.get('players', []) if x['id'] == L['pid']), None)
                if not P: return None
                PLAYERS[pk] = dict(name=P['name'], sub=f"{P.get('pos', '')} · {P['team']} · {P.get('toi', '')} min a game", cols=['Date', 'Opp', 'TOI', 'Shots', 'G', 'A', 'Blk'],
                                   rows=[[g['d'].replace('-', '/'), g['o'], g.get('toi'), g.get('sog'), g.get('g'), g.get('a'), g.get('blk')] for g in P.get('log', [])])
    cols = PLAYERS[pk]['cols']
    name = {'pts': 'Pts', 'reb': 'Reb', 'ast': 'Ast', 'fg3m': '3PM', 'pra': 'PRA', 'sog': 'Shots', 'saves': 'Saves'}.get(L.get('market'))
    if name not in cols or L.get('line') is None: return dict(pk=pk)
    return dict(pk=pk, col=cols.index(name), line=float(L['line']), side=L.get('side') or 'Over')


def _nfl_stat(L, logs):
    import re
    pid = L.get('pid')
    if not pid or pid not in logs: return None
    pk = 'NFL|' + pid; X = logs[pid]; qb = bool(X.get('p'))
    if pk not in PLAYERS:
        cols = ['Wk', 'Opp'] + (['C/Att', 'Pass yds', 'Pass TD', 'Int', 'Car', 'Rush yds', 'TD'] if qb else ['Car', 'Rush yds', 'Tgt', 'Rec', 'Rec yds', 'TD'])
        rows = []
        for i, g in enumerate(X['g']):
            r = [g[0], ('@ ' if g[2] else 'vs ') + g[1]]
            if g[3] is None: rows.append(r + [None] * (len(cols) - 2)); continue
            if qb: q = X['p'][i]; r += [f'{q[0]}/{q[1]}', q[2], q[3], q[4]]
            rows.append(r + ([g[3], g[4], g[8]] if qb else [g[3], g[4], g[5], g[6], g[7], g[8]]))
        PLAYERS[pk] = dict(name=X['name'], sub=f"{X.get('pos', '')} · {X.get('team', '')} · season", cols=cols, rows=rows)
    cols = PLAYERS[pk]['cols']; i = L['id']
    col = {'Pass': 'Pass yds', 'Rush': 'Rush yds', 'Rec': 'Rec yds', 'Recs': 'Rec'}
    m = re.match(r'^y-.+-(Pass|Rush|Rec|Recs)-(Over|Under)-([\d.]+)$', i)
    if m and col[m.group(1)] in cols: return dict(pk=pk, col=cols.index(col[m.group(1)]), line=float(m.group(3)), side=m.group(2))
    m = re.match(r'^m-.+-(Pass|Rush|Rec|Recs)-(\d+)$', i)
    if m and col[m.group(1)] in cols: return dict(pk=pk, col=cols.index(col[m.group(1)]), line=int(m.group(2)) - 0.5, side='Over')
    if i.startswith('t-'): return dict(pk=pk, col=cols.index('TD'), line=0.5, side='Over')
    return dict(pk=pk)


# ---- the record (Thomas, 2026-11-25: "save that first set") ----
# Every logged build saves the page's first set of slips, before any Shuffle, for each sports choice, each leg count and each
# book: the same slips anyone opening the page right then would see. Legs are graded by each sport's own grader at the saved
# price (bank.results: NBA/NHL leg_results.json, NFL odds_log/bank/nfl_results.json from nflmodel/record.py, which reads these
# logs through bank.nfl_wanted). A slip loses if any leg loses, a push or void leg drops out, and each distinct slip (same legs,
# same book) counts once, from the first build that showed it.
LOG = os.path.join(ROOT, 'odds_log', 'multi')
COMBOS = [('NFL', 'NBA', 'NHL'), ('NFL', 'NBA'), ('NFL', 'NHL'), ('NBA', 'NHL')]
MAX_LEGS, N_SUG, EVEN, STAKE = 9, 6, 2.0, 10
ORDER = ('NFL', 'NBA', 'NHL')


def _t(s):
    import datetime as dt
    return dt.datetime.fromisoformat(s.replace('Z', '+00:00')) if s else None


def slips(pool, sports, k, n, book, now):
    """board/multi_app.js slips() with no Shuffle: the page's first set."""
    xs = [dict(L, price=L['offers'][book]) for L in pool if L['sport'] in sports and L['offers'].get(book) is not None and _t(L['start']) > now]
    xs.sort(key=lambda L: -L['p'])
    cap = -(-k // len(sports)); used, out = set(), []
    for _ in range(n):
        pick, games, per = [], set(), {}
        def fits(L):
            return (L['id'] not in used and not (L['who'] and L['who'] in used) and L['game'] not in games and per.get(L['sport'], 0) < cap
                    and not (L['who'] and any(x['who'] == L['who'] for x in pick)))
        def take(L): pick.append(L); games.add(L['game']); per[L['sport']] = per.get(L['sport'], 0) + 1
        ok = True
        for sp in sports:
            L = next((x for x in xs if x['sport'] == sp and fits(x)), None)
            if not L: ok = False; break
            take(L)
        if not ok: break
        while len(pick) < k:
            L = next((x for x in xs if fits(x)), None)
            if not L: break
            take(L)
        if len(pick) < k: break
        for L in pick:
            used.add(L['id'])
            if L['who']: used.add(L['who'])
        pick.sort(key=lambda L: (ORDER.index(L['sport']), _t(L['start'])))
        d = p = 1.0
        for L in pick: d *= BANK.dec(L['price']); p *= L['p']
        out.append(dict(legs=pick, d=d, p=p))
    return out


def best(pool, sports, book, now):
    for k in range(len(sports), MAX_LEGS + 1):
        s = slips(pool, sports, k, 1, book, now)
        if s and s[0]['d'] >= EVEN: return k
    return len(sports)


def first_sets(pool, now):
    """{'NFL+NBA+NHL|3|Fanatics': [slip, ...]} for every sports choice, leg count and book, plus each choice's star size."""
    out, star = {}, {}
    for c in COMBOS:
        for b in BOOKS:
            star['+'.join(c) + '|' + b] = best(pool, c, b, now)
            for k in range(len(c), MAX_LEGS + 1):
                v = slips(pool, c, k, N_SUG, b, now)
                if v: out[f"{'+'.join(c)}|{k}|{b}"] = v
    return out, star


def log(pool, now):
    """odds_log/multi/<ET day>_<stamp>.json, the same shape as the Bank Builder logs (bank.nfl_wanted reads both)."""
    from zoneinfo import ZoneInfo
    g = {(L['sport'], L['id']) for L in BANK.gradable([dict(L, id=L['gid']) for L in pool])}
    ok = [L for L in pool if (L['sport'], L['gid']) in g]
    S, star = first_sets(ok, now)
    if not S: return None
    os.makedirs(LOG, exist_ok=True)
    f = os.path.join(LOG, f"{now.astimezone(ZoneInfo('America/New_York')).strftime('%Y-%m-%d')}_{now.strftime('%Y-%m-%dT%H%MZ')}.json")
    if os.path.exists(f): return f
    import glob
    slim = lambda L: dict(sport=L['sport'], day=L['day'], id=L['gid'], label=L['label'], game=L['game'], start=L['start'], price=int(L['price']), p=round(L['p'], 4))
    txt = json.dumps({k: [dict(p=round(s['p'], 4), ret=round(s['d'], 4), top=i == 0, star=int(k.split('|')[1]) == star[k.split('|')[0] + '|' + k.split('|')[2]],
                               legs=[slim(L) for L in s['legs']]) for i, s in enumerate(v)] for k, v in S.items()}, separators=(',', ':'))
    last = sorted(glob.glob(os.path.join(LOG, '*_*T*.json')))[-1:]
    if last and open(last[0]).read() == txt: return last[0]   # same slips as the last build (a rebuild that changed nothing)
    open(f, 'w').write(txt)
    return f


def grade():
    import glob, math
    res = BANK.results()
    rows, seen = [], set()
    for f in sorted(glob.glob(os.path.join(LOG, '*_*T*.json'))):
        day = os.path.basename(f)[:10]
        for key, v in json.load(open(f)).items():
            combo, k, book = key.split('|')
            for s in v:
                sk = (book, frozenset((L['sport'], L['day'], L['id']) for L in s['legs']))
                if sk in seen: continue
                seen.add(sk)
                rs = [res.get((L['sport'], L['day'], L['id'])) for L in s['legs']]
                if 'loss' in rs: out, units = 'lost', -1.0
                elif any(r is None for r in rs): out, units = 'open', None
                else:
                    won = [L for L, r in zip(s['legs'], rs) if r == 'win']
                    out, units = ('push', 0.0) if not won else ('won', math.prod(BANK.dec(L['price']) for L in won) - 1)
                rows.append(dict(day=day, gday=max(BANK._gday(L) or day for L in s['legs']), combo=combo, size=int(k), book=book, top=s['top'], star=s['star'],
                                 result=out, units=units, p=s['p'], ret=s['ret'],
                                 legs=[dict(sport=L['sport'], label=L['label'], price=L['price'], p=L['p'], result=r) for L, r in zip(s['legs'], rs)]))
    import calib as CAL
    rep = report(rows)
    rep['by_period'] = CAL.by_period([r['gday'] for r in rows], lambda ds: report([r for r in rows if r['gday'] in ds]))
    return rep


def report(rows):
    groups = []

    def grp(name, x, sub=False):
        x = [r for r in x if r['result'] in ('won', 'lost')]
        if not x: return
        w = sum(r['result'] == 'won' for r in x); u = sum(r['units'] for r in x)
        groups.append(dict(group=name, sub=sub, bets=len(x), won=w, lost=len(x) - w, hit=w / len(x), exp_hit=sum(r['p'] for r in x) / len(x),
                           units=round(u, 2), roi=u / len(x), dollars=round(u * STAKE, 2)))
    grp('All slips', rows)
    grp('Likeliest slip of each set', [r for r in rows if r['top']])
    grp('★ leg count, likeliest slip', [r for r in rows if r['top'] and r['star']])
    for c in COMBOS: grp(' + '.join(c), [r for r in rows if r['combo'] == '+'.join(c)], True)
    for k in range(2, MAX_LEGS + 1): grp(f'{k} legs', [r for r in rows if r['size'] == k], True)
    for b in BOOKS: grp(f'At {b}', [r for r in rows if r['book'] == b], True)
    legs = {}   # every distinct leg that went into a slip, as a straight bet, by sport
    for r in rows:
        for L in r['legs']:
            if L['result'] in ('win', 'loss'): legs[(L['sport'], L['label'], L['price'])] = (L['result'] == 'win', L['p'])
    by_sport = []
    for sp in ORDER:
        x = [v for (s, _, _), v in legs.items() if s == sp]
        if x: by_sport.append(dict(sport=sp, n=len(x), won=sum(w for w, _ in x), exp=sum(p for _, p in x) / len(x)))
    done = [r for r in rows if r['result'] in ('won', 'lost', 'push')]
    # each page setting on its own (Thomas, 2026-11-25: "I did NHL and NBA and there were only two bets and it went 1-1"): the
    # Record tab leads with the slips for the Sports / Legs / Book he picks, the same slips the Slips tab showed for that setting
    sets = {}
    for r in rows:
        x = sets.setdefault(f"{r['combo']}|{r['size']}|{r['book']}", dict(won=0, lost=0, push=0, open=0, exp=0.0, units=0.0, slips=[]))
        if r['result'] == 'open': x['open'] += 1; continue
        x[r['result']] += 1; x['units'] += r['units']
        if r['result'] != 'push': x['exp'] += r['p']
        x['slips'].append({k: r[k] for k in ('gday', 'top', 'result', 'units', 'p', 'ret', 'legs')})
    for x in sets.values():
        x['units'] = round(x['units'], 4); x['exp'] = round(x['exp'], 4); x['slips'] = x['slips'][-12:][::-1]
    return dict(groups=groups, by_sport=by_sport, recent=[r for r in done if r['top']][-15:][::-1], open=sum(r['result'] == 'open' for r in rows), sets=sets)


def build(log_it=True, now=None):
    from zoneinfo import ZoneInfo
    import datetime as dt
    now = now or dt.datetime.now(dt.timezone.utc)
    taken = {}
    for sport, page, tag, k in [('NFL', 'index.html', 'td-data', 'taken'), ('NBA', 'nba.html', 'nba-data', 'dayLabel'), ('NHL', 'nhl.html', 'nhl-data', 'dayLabel')]:
        D = BANK._data(page, tag)
        if D: taken[sport] = D.get(k)
    pool = legs()
    if log_it: log(pool, now)
    D = dict(built=now.strftime('%Y-%m-%dT%H%MZ'), builtET=now.astimezone(ZoneInfo('America/New_York')).strftime(tf('%a %b %-d, %-I:%M %p ET')), taken=taken,
             legs=[{k: v for k, v in L.items() if k not in ('day', 'gid')} for L in pool], players=PLAYERS, stake=STAKE, record=grade())
    B = os.path.join(ROOT, 'board')
    head = open(os.path.join(B, 'head.html')).read().replace('<title>Player Props Board</title>', '<title>Multi-sport parlays</title>')
    data = json.dumps(D, separators=(',', ':')).replace('</', '<\\/')
    html = ('<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n'
            '<meta name="robots" content="noindex, nofollow">\n' + BANK.APP_HEAD + head + BANK.SPORT_CSS + '\n<style>\n' + open(os.path.join(B, 'bank.css')).read()
            + open(os.path.join(B, 'multi.css')).read() + '</style>\n</head>\n<body>\n'
            + BANK.nav('multi') + open(os.path.join(B, 'multi_body.html')).read()
            + f'<script type="application/json" id="multi-data">{data}</script>\n<script>\n' + open(os.path.join(B, 'multi_app.js')).read() + '</script>\n</body>\n</html>\n')
    os.makedirs(SITE, exist_ok=True)
    open(os.path.join(SITE, 'multi.html'), 'w').write(html)
    n = {}
    for L in D['legs']: n[L['sport']] = n.get(L['sport'], 0) + 1
    print('Multi-sport:', ', '.join(f'{v} {k}' for k, v in sorted(n.items())) or 'no', 'legs -> board/site/multi.html')
    return D


def safe_build(log_it=True, now=None):
    """A Multi-sport failure never stops a board run."""
    try:
        return build(log_it, now)
    except Exception as e:
        import traceback; traceback.print_exc(); print('Multi-sport skipped:', e)
