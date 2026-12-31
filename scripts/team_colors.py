"""Team colors for every sport page (Thomas, 2026-12-04): writes the color table inside board/site/teams.js.

The split matchup design Thomas picked for the Friends game list (away color left, home color right, slanted divider)
is used on the NFL, College, NBA, NHL, Ladder and Multi-sport pages. NFL uses the hand-picked colors from the Friends
page; NBA, NHL and college come from ESPN's free team API (color + alternateColor). No Odds API calls.

Text color: the team's alternate color when it is a real color (not black, white or gray) and reads well on the team
color (contrast 3:1+, the WCAG bar for large bold text); otherwise white, or near-black on light team colors.

Run again only when teams change (a relocation, a new college matchup): python scripts/team_colors.py
"""
import csv
import glob
import json
import os
import re
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'board', 'site', 'teams.js')
ESPN = 'https://site.api.espn.com/apis/site/v2/sports/{}/teams?limit=1000'

# same as TEAM in board/friends_app.js (Thomas approved these on 2026-12-04)
NFL = {'ARI': ('#97233F', '#FFFFFF'), 'ATL': ('#A71930', '#FFFFFF'), 'BAL': ('#241773', '#FFFFFF'), 'BUF': ('#00338D', '#FFFFFF'),
       'CAR': ('#0085CA', '#101820'), 'CHI': ('#0B162A', '#FFFFFF'), 'CIN': ('#FB4F14', '#000000'), 'CLE': ('#311D00', '#FF3C00'),
       'DAL': ('#003594', '#FFFFFF'), 'DEN': ('#FB4F14', '#002244'), 'DET': ('#0076B6', '#FFFFFF'), 'GB': ('#203731', '#FFB612'),
       'HOU': ('#03202F', '#FFFFFF'), 'IND': ('#002C5F', '#FFFFFF'), 'JAX': ('#006778', '#D7A22A'), 'KC': ('#E31837', '#FFB81C'),
       'LV': ('#000000', '#A5ACAF'), 'LAC': ('#0080C6', '#FFC20E'), 'LA': ('#003594', '#FFA300'), 'MIA': ('#008E97', '#FFFFFF'),
       'MIN': ('#4F2683', '#FFC62F'), 'NE': ('#002244', '#FFFFFF'), 'NO': ('#101820', '#D3BC8D'), 'NYG': ('#0B2265', '#FFFFFF'),
       'NYJ': ('#125740', '#FFFFFF'), 'PHI': ('#004C54', '#FFFFFF'), 'PIT': ('#101820', '#FFB612'), 'SF': ('#AA0000', '#FFFFFF'),
       'SEA': ('#002244', '#69BE28'), 'TB': ('#D50A0A', '#FFFFFF'), 'TEN': ('#0C2340', '#4B92DB'), 'WAS': ('#5A1414', '#FFB612')}
NFL_ALIAS = {'LAR': 'LA', 'WSH': 'WAS', 'JAC': 'JAX', 'OAK': 'LV', 'SD': 'LAC', 'STL': 'LA'}
# the NHL board uses NHL abbreviations; ESPN's differ for these teams
NHL_FROM_ESPN = {'LA': 'LAK', 'NJ': 'NJD', 'SJ': 'SJS', 'TB': 'TBL', 'UTAH': 'UTA'}


def _lum(h):
    c = [int(h[i:i + 2], 16) / 255 for i in (1, 3, 5)]
    c = [x / 12.92 if x <= 0.03928 else ((x + 0.055) / 1.055) ** 2.4 for x in c]
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]


def contrast(a, b):
    la, lb = sorted((_lum(a), _lum(b)), reverse=True)
    return (la + 0.05) / (lb + 0.05)


def _hex(s):
    s = (s or '').strip().lstrip('#')
    return '#' + s.upper() if re.fullmatch(r'[0-9a-fA-F]{6}', s) else None


def _gray(h):
    r, g, b = (int(h[i:i + 2], 16) for i in (1, 3, 5))
    return max(r, g, b) - min(r, g, b) < 40


def pick(color, alt):
    bg = _hex(color) or '#5B6660'
    fg = _hex(alt)
    if fg and not _gray(fg) and contrast(bg, fg) >= 3:   # a real second team color (gold, silver-blue...) that reads well
        return bg, fg
    if contrast(bg, '#FFFFFF') >= 3:                      # otherwise white, like most team wordmarks
        return bg, '#FFFFFF'
    return bg, max(('#101820', fg or '#101820'), key=lambda c: contrast(bg, c))


def espn(path):
    req = urllib.request.Request(ESPN.format(path), headers={'User-Agent': 'Mozilla/5.0'})
    D = json.load(urllib.request.urlopen(req, timeout=30))
    return [t['team'] for t in D['sports'][0]['leagues'][0]['teams']]


def cfb_ids():
    """ESPN id -> the abbreviations the college board has used, for every team in cfb_data (FBS plus FCS opponents)."""
    ids = {}
    for f in sorted(glob.glob(os.path.join(ROOT, 'cfb_data', 'games_*.csv'))):
        for r in csv.DictReader(open(f)):
            for s in ('home', 'away'):
                ids.setdefault(r[s + '_id'], set()).add(r[s])
    return ids


def build():
    T = {'nfl': dict(NFL), 'nba': {}, 'nhl': {}, 'cfb': {}}
    for a, b in NFL_ALIAS.items():
        T['nfl'][a] = NFL[b]
    for t in espn('basketball/nba'):
        T['nba'][t['abbreviation']] = pick(t.get('color'), t.get('alternateColor'))
    for t in espn('hockey/nhl'):
        T['nhl'][NHL_FROM_ESPN.get(t['abbreviation'], t['abbreviation'])] = pick(t.get('color'), t.get('alternateColor'))
    ids = cfb_ids()
    for t in espn('football/college-football'):
        for ab in ids.get(str(t['id']), ()):
            T['cfb'][ab] = pick(t.get('color'), t.get('alternateColor'))
    return T


def write(T):
    js = open(OUT).read()
    body = '\n'.join(f"    {s}: {{ " + ', '.join(f"{json.dumps(k)}: ['{v[0]}', '{v[1]}']" for k, v in sorted(m.items())) + ' },'
                     for s, m in T.items())
    new = re.sub(r'// <colors>.*?// </colors>', lambda m: '// <colors>\n' + body + '\n    // </colors>', js, flags=re.S)
    open(OUT, 'w').write(new)
    print('wrote', OUT, {s: len(m) for s, m in T.items()})


if __name__ == '__main__':
    write(build())
