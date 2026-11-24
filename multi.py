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
        pools = PZ.nfl_pools(D['legs'], 'Fanatics'); dk = PZ.nfl_pools(D['legs'], 'DraftKings')
        seen = set()
        for L in pools['likely'] + pools['_alt_first'] + dk['likely'] + dk['_alt_first']:
            if L['id'] in seen: continue
            seen.add(L['id'])
            out.append(dict(sport='NFL', id=L['id'], label=PZ._name(L), game=L['game'], start=st.get(L['game']), p=L['p'], offers=_offers(L),
                            who='' if L['kind'] == 'Game' else 'nfl|' + str(L.get('who')), win=L['kind'] == 'Game' and not str(L.get('key', '')).endswith('-total'),
                            kind=L['kind']))
    for sport, page, tag in [('NBA', 'nba.html', 'nba-data'), ('NHL', 'nhl.html', 'nhl-data')]:
        D = BANK._data(page, tag)
        if not D: continue
        st = {g['game']: g.get('start') for g in D.get('games', [])}
        if sport == 'NBA': ok = PZ.nba_likely
        else:
            ok = lambda L: not L.get('flags') and L.get('price') is not None and (
                (L.get('alt') and L['p'] >= 0.7 and L['edge'] >= -3 and L['price'] >= -500)
                or ((L['edge'] >= -3 or L.get('pick')) and L['p'] >= 0.55 and L['price'] >= -200))
        seen = set()
        for L in D['legs']:
            if L.get('price') is None or not ok(L): continue
            k = (L['label'], L['price'])   # the NBA board can list one alt rung twice
            if k in seen: continue
            seen.add(k)
            out.append(dict(sport=sport, id=L['id'], label=L['label'], game=L['game'], start=st.get(L['game']), p=L['p'], offers=_offers(L),
                            who=f"{sport.lower()}|{L['pid']}" if L.get('pid') and L.get('kind') not in ('Moneyline', 'Spread', 'Total', 'Puck line') else '',
                            win=L.get('market') in ('moneyline', 'spread', 'puckline'), kind=L.get('kind')))
    return sorted([L for L in out if L['offers'] and L['start']], key=lambda L: -L['p'])


def build():
    from zoneinfo import ZoneInfo
    import datetime as dt
    now = dt.datetime.now(dt.timezone.utc)
    taken = {}
    for sport, page, tag, k in [('NFL', 'index.html', 'td-data', 'taken'), ('NBA', 'nba.html', 'nba-data', 'dayLabel'), ('NHL', 'nhl.html', 'nhl-data', 'dayLabel')]:
        D = BANK._data(page, tag)
        if D: taken[sport] = D.get(k)
    D = dict(built=now.strftime('%Y-%m-%dT%H%MZ'), builtET=now.astimezone(ZoneInfo('America/New_York')).strftime('%a %b %-d, %-I:%M %p ET'), taken=taken, legs=legs())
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


def safe_build():
    """A Multi-sport failure never stops a board run."""
    try:
        return build()
    except Exception as e:
        import traceback; traceback.print_exc(); print('Multi-sport skipped:', e)
