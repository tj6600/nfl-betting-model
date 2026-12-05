"""Which sportsbook the boards price, grade and link at.

Thomas, 2026-11-23: Fanatics first, DraftKings as the fallback when Fanatics doesn't list a market.
The Odds API bills every 10 bookmakers as one region, so pulling 'fanatics,draftkings' costs the same credits as
'draftkings' alone. College football stays on DraftKings: its lines come free from ESPN, which only carries DraftKings.

Betslip links
  * DraftKings: https://sportsbook.draftkings.com/?outcomes=<sid>+<sid> (outcome ids from includeSids).
  * Fanatics: The Odds API's includeLinks gives each Fanatics outcome a share-bet link whose deep_link_sub1 is
    {"legs": [{"eventId", "marketId", "selectionId"}]}. fx() keeps that one leg as "eventId:marketId:selectionId", and
    fanatics_url() / board/site/share.js builds one link holding every leg of a slip. includeLinks costs no credits.
"""
import json, urllib.parse

PRIMARY, FALLBACK = 'Fanatics', 'DraftKings'
ORDER = [PRIMARY, FALLBACK]                       # preference order (titles, as The Odds API spells them)
KEY = {'Fanatics': 'fanatics', 'DraftKings': 'draftkings'}
TITLE = {v: k for k, v in KEY.items()}
ALL = {'fanatics': 'Fanatics', 'draftkings': 'DraftKings', 'fanduel': 'FanDuel'}   # books a user can pick in My settings
# price-check books (Thomas, 2026-12-03): pulled alongside, never graded or linked; a leg shows "BetMGM -300 pays more" when one of
# them (or another ALL book) pays more at the same number. Logged legs Nov 24-Dec 1: best of Fanatics/DK/FanDuel would have cut NBA
# losses from -4.5% to -3.5% per leg. The Odds API bills every 10 bookmakers as one region, so these cost no extra credits.
SHOP = {'betmgm': 'BetMGM', 'williamhill_us': 'Caesars', 'betrivers': 'BetRivers'}
API_BOOKS = ','.join(KEY[b] for b in ORDER) + ',fanduel,' + ','.join(SHOP)   # bookmakers= for pulls that filter books (<= 10 books: same credits)
assert len(API_BOOKS.split(',')) <= 10
ABBR = {'Fanatics': 'FAN', 'DraftKings': 'DK'}
SINCE = '2026-11-24'   # games before this (week 11 and earlier, picked at DraftKings) stay graded at DraftKings


def better(L, prices):
    """[book title, price] of the best-paying other book at the same number as leg L, when its break-even is at least 1 pt lower
    than the leg's own price (-380 vs -375 isn't worth a second account), else None. prices: {title: american price}."""
    dec = lambda a: 1 + a / 100 if a > 0 else 1 + 100 / -a
    best = max(((t, p) for t, p in prices.items() if t != L.get('book') and p is not None), key=lambda x: dec(x[1]), default=None)
    return [best[0], int(best[1])] if best and 1 / dec(L['price']) - 1 / dec(best[1]) >= 0.01 else None


def title(b):
    """'fanatics' or 'Fanatics' -> 'Fanatics' (None for other books)."""
    return b if b in KEY else TITLE.get(b)


def pick(offers):
    """The book a bet is priced at: the first book in ORDER that offers it. offers: {title: price} or a set of titles."""
    return next((b for b in ORDER if b in offers), None)


def fx(link):
    """Fanatics leg id 'eventId:marketId:selectionId' from an outcome's share link, or None."""
    if not link or 'fanatics' not in link: return None
    try:
        q = urllib.parse.parse_qs(urllib.parse.urlparse(link).query)
        leg = json.loads(q['deep_link_sub1'][0])['legs'][0]
        return f"{leg['eventId']}:{leg['marketId']}:{leg['selectionId']}"
    except Exception:
        return None


def fd(link):
    """FanDuel leg id 'marketId:selectionId' from an outcome's addToBetslip link (includeLinks), or None."""
    if not link or 'fanduel' not in link: return None
    q = urllib.parse.parse_qs(urllib.parse.urlparse(link).query)
    m, s = (q.get('marketId') or [None])[0], (q.get('selectionId') or [None])[0]
    return f'{m}:{s}' if m and s else None


def fanduel_url(fds):
    """One FanDuel betslip link holding every leg (fd ids): addToBetslip?marketId[0]=..&selectionId[0]=..&marketId[1]=.."""
    xs = [x.split(':', 1) for x in fds if x]
    q = '&'.join(f'marketId[{i}]={m}&selectionId[{i}]={s}' for i, (m, s) in enumerate(xs))
    return 'https://sportsbook.fanduel.com/addToBetslip?' + q


def bet_id(book, link=None, sid=None):
    """A leg's betslip id at a book key: Fanatics 'e:m:s', FanDuel 'm:s' (from links), DraftKings outcome sid."""
    if book == 'fanatics': return fx(link)
    if book == 'fanduel': return fd(link)
    return sid if isinstance(sid, str) and sid else None


def fanatics_url(fxs):
    """One Fanatics betslip link holding every leg (fx ids)."""
    legs = [dict(zip(['eventId', 'marketId', 'selectionId'], x.split(':'))) for x in fxs if x]
    sub = urllib.parse.quote(json.dumps({'legs': legs}, separators=(',', ':')), safe='')
    return ('https://fanatics.onelink.me/5kut?deep_link_value=consume-betslip&af_force_deeplink=true&pid=share_bet'
            f'&deep_link_sub1={sub}')
