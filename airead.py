"""AI read: before a props run, Claude reads the free news for each game and suggests bounded changes to players' roles.

What a bettor "thinks about" that the stat models only learn weeks later: a back who is splitting carries now, a starter
coming back, a goalie who is not starting, a player whose minutes are being cut. For each game Claude gets
  - ESPN's free injury report, including the beat-writer notes on players who are active (who is practicing, who starts),
  - ESPN team news headlines from the last week,
  - the depth chart (NFL),
  - our own numbers: each player's baseline (the share our model already uses) and his last 3 games,
and returns a list of adjustments: player, stat, a multiplier on his expected share (carries/targets for NFL; shots,
ice time or saves for NHL; minutes for NBA), a confidence and a one-line reason. Multipliers are clipped to
LO..HI and shrunk by confidence, so one read can never move a projection far.

SHADOW MODE (Thomas, 2026-12-02): the board shows the AI note and a second "AI chance" beside the normal chance; both are
graded (grade()). The AI never changes the chance used for picks, parlays or the record until it beats the plain model.

Needs an Anthropic API key in the environment variable GOONER_AI_KEY (deliberately not ANTHROPIC_API_KEY, so Claude Code
itself never picks it up). With no key, no `anthropic` package, no network or the weekly budget spent, every function here
returns empty and the runs carry on exactly as before. No Odds API credits are used.

Each game is read at most once per MAX_AGE_H hours (a second run the same day reuses the saved read), and only before it
starts (no hindsight). Reads and their cost are saved in odds_log/ai_read/.
"""
import os, json, math, re, glob, unicodedata, urllib.request, datetime as dt

ROOT = os.path.dirname(os.path.abspath(__file__))
DIR = os.path.join(ROOT, 'odds_log', 'ai_read')
KEY_ENV = 'GOONER_AI_KEY'
MODEL = os.environ.get('GOONER_AI_MODEL', 'claude-opus-5-5')
EFFORT = os.environ.get('GOONER_AI_EFFORT', 'medium')
MAX_AGE_H = float(os.environ.get('GOONER_AI_MAX_AGE_H', '20'))
# a game read earlier is read again only once it is this close to starting (NFL: Monday's read, then one fresh read before the game)
REREAD_WITHIN_H = float(os.environ.get('GOONER_AI_REREAD_WITHIN_H', '48'))
# weekly spending caps in US dollars, per sport (last 7 days of reads). Override with GOONER_AI_WEEKLY_NFL etc.
WEEKLY_USD = {s: float(os.environ.get(f'GOONER_AI_WEEKLY_{s.upper()}', v)) for s, v in {'nfl': 4, 'nhl': 4, 'nba': 3}.items()}
PRICE = {'claude-opus-5-5': (4.0, 20.0), 'claude-opus-5': (5.0, 25.0), 'claude-opus-4-8': (5.0, 25.0),
         'claude-sonnet-5-5': (2.0, 10.0), 'claude-haiku-5-5': (0.1, 0.5)}   # $ per million input / output tokens
LO, HI = 0.6, 1.5                     # a read can cut a share to 60% or raise it to 150%, no further
CONF_W = {'high': 1.0, 'medium': 0.6, 'low': 0.3}   # how much of the suggested change is applied (in log terms)
STATS = {'nfl': ['carries', 'targets'], 'nhl': ['shots', 'toi', 'saves'], 'nba': ['minutes']}
UA = {'User-Agent': 'Mozilla/5.0'}
ESPN = {'nfl': 'football/nfl', 'nhl': 'hockey/nhl', 'nba': 'basketball/nba'}

SYSTEM = """You help a sports betting model "think" like a sharp human bettor before player props are priced.

The model projects each player from recency-weighted averages of his past games, so it is slow to react to role changes that
a person reading the news would see right away: a running back now splitting the work, a receiver who just became the WR1
because a teammate is out, a goalie who is not starting tonight, a player on a minutes restriction, a hot new lineup or
power-play unit, a coach saying someone will get more work.

You get one game: the injury report with beat-writer notes, recent team news headlines, the depth chart when there is one, and
for each player the share the model already assumes (its "baseline") next to his last 3 games. Suggest adjustments ONLY where
the information gives a concrete, specific reason the baseline is wrong for THIS game. Most players need no adjustment; an
empty list is a good answer. Never adjust someone just because last 3 games were high or low unless the news or a clear
role change (depth chart, teammate out or back) explains it; the model already weighs recent games.

Each adjustment is a multiplier on the player's expected share of the named stat for this game: 1.15 means 15% more than the
baseline, 0.8 means 20% less. Keep it between 0.6 and 1.5. Use confidence "high" only when a reliable report states it
(a confirmed starter, a teammate ruled out, a coach announcing a timeshare), "medium" for a strong inference, "low" for a
lean. Take into account that when one player loses work, teammates gain it. Mention contract incentives or milestones only
if the provided news says so. Do not invent news: base every reason on the provided text or numbers, and keep each reason
under 25 words in plain English (no jargon a casual bettor wouldn't know). The game_note is one or two sentences on what
matters most for player props in this game, or an empty string."""

SPORT_NOTE = {
    'nfl': 'Stats you may adjust: "carries" (rushing attempts) and "targets" (passes thrown his way). Rushing yards follow '
           'carries; receiving yards and receptions follow targets.',
    'nhl': 'Stats you may adjust: "shots" (shots on goal for a skater), "toi" (a skater\'s ice time, which scales his shots) '
           'and "saves" (a goalie). If the goalie listed may not start, give him "saves" below 1 and say why.',
    'nba': 'Stat you may adjust: "minutes". Points, rebounds, assists and threes all scale with minutes. A player coming back from '
           'injury on a minutes limit, a new starter, or a teammate out are the usual reasons.',
}


def key(s):
    s = unicodedata.normalize('NFKD', str(s)).encode('ascii', 'ignore').decode().lower()
    s = re.sub(r'\b(jr|sr|ii|iii|iv)\b\.?', '', s)
    return re.sub(r'[^a-z]', '', s)


def available():
    """True when a read can be made: key set and the anthropic package installed (installed here once if missing, since the
    scheduled runs start in fresh cloud sessions)."""
    if not os.environ.get(KEY_ENV):
        return False
    try:
        import anthropic  # noqa: F401
        return True
    except Exception:
        pass
    try:
        import subprocess, sys
        subprocess.run([sys.executable, '-m', 'pip', 'install', '-q', 'anthropic'], check=True, timeout=300, capture_output=True)
        import anthropic  # noqa: F401,F811
        return True
    except Exception as e:
        print('AI read: anthropic package unavailable:', e)
        return False


# ---------------- free ESPN context ----------------
def _get(url, timeout=20):
    return json.load(urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=timeout))


_CACHE = {}


def espn_injuries(sport):
    """{team abbreviation (ESPN's): [dict(name, pos, status, note)]}, including active players with a beat-writer note."""
    if ('inj', sport) in _CACHE:
        return _CACHE[('inj', sport)]
    out = {}
    try:
        d = _get(f'https://site.api.espn.com/apis/site/v2/sports/{ESPN[sport]}/injuries')
        for t in d.get('injuries', []):
            for i in t.get('injuries', []):
                a = i.get('athlete', {}); ab = (a.get('team') or {}).get('abbreviation')
                note = i.get('shortComment') or ''
                long_ = i.get('longComment') or ''
                if long_ and long_ != note: note = f'{note} {long_}'.strip()
                out.setdefault(ab, []).append(dict(name=a.get('displayName'), pos=(a.get('position') or {}).get('abbreviation', ''),
                                                   status=i.get('status'), date=(i.get('date') or '')[:10], note=note[:600]))
    except Exception as e:
        print('AI read: ESPN injuries unavailable:', e)
    _CACHE[('inj', sport)] = out
    return out


def espn_news(sport, team, days=7, n=8):
    """Headlines (and short descriptions) of this team's own news from the last `days` days, league-wide roundups left out."""
    ck = ('news', sport, team)
    if ck in _CACHE:
        return _CACHE[ck]
    out = []
    try:
        d = _get(f'https://site.api.espn.com/apis/site/v2/sports/{ESPN[sport]}/news?team={team.lower()}&limit=25')
        cut = dt.datetime.now(dt.timezone.utc) - dt.timedelta(days=days)
        for a in d.get('articles', []):
            teams = [c for c in a.get('categories', []) if c.get('type') == 'team']
            if len(teams) > 2 or a.get('type') == 'Media':
                continue
            try:
                when = dt.datetime.fromisoformat(a['published'].replace('Z', '+00:00'))
            except Exception:
                continue
            if when < cut:
                continue
            out.append(f"{a['published'][:10]}: {a.get('headline', '')}" + (f" - {a['description']}" if a.get('description') and a.get('description') != a.get('headline') else ''))
            if len(out) >= n:
                break
    except Exception as e:
        print(f'AI read: ESPN news unavailable for {team}:', e)
    _CACHE[ck] = out
    return out


def espn_depth_nfl(team):
    """{'QB': [...], 'RB': [...], 'WR': [...], 'TE': [...]} from ESPN's depth chart, top 3 at each."""
    out = {}
    try:
        d = _get(f'https://site.api.espn.com/apis/site/v2/sports/football/nfl/teams/{team.lower()}/depthcharts')
        for ch in d.get('depthchart', []):
            for pk, pos in ch.get('positions', {}).items():
                P = pk.upper().rstrip('0123456789')
                if P in ('QB', 'RB', 'WR', 'TE'):
                    names = [x.get('displayName') for x in pos.get('athletes', [])[:3]]
                    out.setdefault(P, [])
                    out[P] += [x for x in names if x not in out[P]]
    except Exception as e:
        print(f'AI read: ESPN depth chart unavailable for {team}:', e)
    return out


# ---------------- reads (saved, budgeted) ----------------
def _path(sport, slate):
    return os.path.join(DIR, f'{sport}_{slate}.json')


def load(sport, slate):
    """The saved reads for a slate: {'games': {game: {...}}}; empty when none."""
    p = _path(sport, slate)
    try:
        return json.load(open(p))
    except Exception:
        return {'games': {}}


def spent(sport, days=7):
    """Dollars spent on reads for this sport in the last `days` days."""
    cut = (dt.datetime.now(dt.timezone.utc) - dt.timedelta(days=days)).strftime('%Y-%m-%dT%H:%M')
    tot = 0.0
    for f in glob.glob(os.path.join(DIR, f'{sport}_*.json')):
        try:
            for g in json.load(open(f)).get('games', {}).values():
                for c in g.get('calls', []):
                    if c.get('at', '') >= cut: tot += float(c.get('usd', 0))
        except Exception:
            pass
    return tot


SCHEMA = {
    'type': 'object',
    'properties': {
        'game_note': {'type': 'string'},
        'adjustments': {'type': 'array', 'items': {
            'type': 'object',
            'properties': {
                'player': {'type': 'string'}, 'team': {'type': 'string'},
                'stat': {'type': 'string'}, 'multiplier': {'type': 'number'},
                'confidence': {'type': 'string', 'enum': ['low', 'medium', 'high']},
                'reason': {'type': 'string'}},
            'required': ['player', 'team', 'stat', 'multiplier', 'confidence', 'reason'],
            'additionalProperties': False}},
    },
    'required': ['game_note', 'adjustments'],
    'additionalProperties': False,
}


def _ask(sport, text):
    """One Claude call; returns (parsed dict, call record). Raises on failure."""
    import anthropic
    client = anthropic.Anthropic(api_key=os.environ[KEY_ENV], max_retries=2, timeout=300)
    r = client.beta.messages.create(
        model=MODEL, max_tokens=16000,
        system=SYSTEM + '\n\n' + SPORT_NOTE[sport],
        messages=[{'role': 'user', 'content': text}],
        output_config={'effort': EFFORT, 'format': {'type': 'json_schema', 'schema': SCHEMA}},
        betas=['server-side-fallback-2026-07-01'], fallbacks='default',   # a declined request reruns on a fallback model
    )
    if r.stop_reason == 'refusal':
        raise RuntimeError('declined')
    if r.stop_reason == 'max_tokens':
        raise RuntimeError('ran out of tokens')
    txt = next(b.text for b in r.content if b.type == 'text')
    pin, pout = PRICE.get(r.model, PRICE.get(MODEL, (5.0, 25.0)))
    u = r.usage
    usd = (u.input_tokens * pin + u.output_tokens * pout) / 1e6
    call = dict(at=dt.datetime.now(dt.timezone.utc).strftime('%Y-%m-%dT%H:%M'), model=r.model, in_tok=u.input_tokens,
                out_tok=u.output_tokens, usd=round(usd, 4))
    return json.loads(txt), call


def _clean(sport, adj, teams):
    out = []
    for a in adj:
        st = str(a.get('stat', '')).lower()
        if st not in STATS[sport]:
            continue
        try:
            m = float(a['multiplier'])
        except Exception:
            continue
        if not math.isfinite(m):
            continue
        m = min(HI, max(LO, m))
        conf = a.get('confidence') if a.get('confidence') in CONF_W else 'low'
        if abs(m - 1) < 0.02:
            continue
        out.append(dict(player=str(a.get('player', ''))[:60], k=key(a.get('player', '')), team=str(a.get('team', ''))[:5].upper(),
                        stat=st, mult=round(m, 3), conf=conf, eff=round(math.exp(CONF_W[conf] * math.log(m)), 3),
                        reason=str(a.get('reason', ''))[:240]))
    return out


def ensure(sport, slate, games):
    """Read every game that needs it and save. games: list of dict(game='AWY @ HOM', start=UTC ISO string,
    teams=[team, team], text=callable returning the prompt). Returns the slate's saved reads (possibly empty).

    Skips (without failing the run): no key, games already started, a read newer than MAX_AGE_H, the weekly budget."""
    R = load(sport, slate)
    if not available():
        if games: print(f'AI read ({sport}): off (no {KEY_ENV} set or anthropic package missing); boards run as before')
        return R
    now = dt.datetime.now(dt.timezone.utc)
    made = 0
    for g in sorted(games, key=lambda x: x.get('start') or ''):
        try:
            st = dt.datetime.fromisoformat(str(g['start']).replace('Z', '+00:00'))
            if st.tzinfo is None: st = st.replace(tzinfo=dt.timezone.utc)
        except Exception:
            st = None
        if st is not None and st <= now:
            continue   # started: never read after the fact
        old = R['games'].get(g['game'])
        if old and old.get('at'):
            age = (now - dt.datetime.fromisoformat(old['at'] + '+00:00')).total_seconds() / 3600
            if age < MAX_AGE_H or (st is not None and (st - now).total_seconds() / 3600 > REREAD_WITHIN_H):
                continue
        if spent(sport) >= WEEKLY_USD[sport]:
            print(f'AI read ({sport}): weekly budget ${WEEKLY_USD[sport]:.2f} reached; remaining games keep their last read or none')
            break
        try:
            text = g['text']()
            res, call = _ask(sport, text)
        except Exception as e:
            print(f"AI read ({sport}) {g['game']}: skipped ({type(e).__name__}: {str(e)[:200]})")
            continue
        calls = (old or {}).get('calls', []) + [call]
        R['games'][g['game']] = dict(at=call['at'], model=call['model'], note=str(res.get('game_note', ''))[:400],
                                     adj=_clean(sport, res.get('adjustments', []), g.get('teams', [])), calls=calls)
        made += 1
        print(f"AI read ({sport}) {g['game']}: {len(R['games'][g['game']]['adj'])} adjustments, ${call['usd']:.3f}")
        os.makedirs(DIR, exist_ok=True)
        json.dump(R, open(_path(sport, slate), 'w'), indent=1)
    if made:
        print(f'AI read ({sport}): {made} games read; ${spent(sport):.2f} spent in the last 7 days (cap ${WEEKLY_USD[sport]:.2f})')
    return R


def lookup(R, game, name, stats):
    """The adjustment for this player: (effective multiplier, record) for the first of `stats` the read adjusted, else (1.0, None)."""
    g = (R or {}).get('games', {}).get(game)
    if not g:
        return 1.0, None
    k = key(name)
    for s in stats:
        for a in g.get('adj', []):
            if a['stat'] == s and (a['k'] == k or (len(k) > 6 and a['k'] and (a['k'] in k or k in a['k']))):
                return float(a['eff']), a
    return 1.0, None


def note_of(a):
    """Short text for the board: 'AI read: +20% carries (high): reason'."""
    if not a:
        return ''
    pct = round((a['mult'] - 1) * 100)
    return f"{'+' if pct > 0 else ''}{pct}% {a['stat'] if a['stat'] != 'toi' else 'ice time'} ({a['conf']}): {a['reason']}"


def game_notes(R):
    return {g: v.get('note', '') for g, v in (R or {}).get('games', {}).items() if v.get('note')}


# ---------------- prompt helpers ----------------
def block(title, lines):
    lines = [l for l in lines if l]
    return f'## {title}\n' + ('\n'.join(lines) if lines else '(none)') + '\n'


def injuries_text(inj, team, positions=None):
    """Injury report lines. With `positions`, players at other positions are listed only when Out/Doubtful, without the note."""
    out = []
    for r in inj.get(team, []):
        if positions is None or r['pos'] in positions:
            out.append(f"- {r['name']} ({r['pos']}), {r['status']}, {r['date']}: {r['note']}")
        elif r['status'] in ('Out', 'Doubtful', 'Injured Reserve'):
            out.append(f"- {r['name']} ({r['pos']}), {r['status']}")
    return out


# ---------------- grading (shadow record) ----------------
def summarize(rows):
    """rows: dicts with p (plain chance of this side), ai_p (AI chance), won (bool). Only props the AI actually changed.
    Returns the shadow record: how often each one's side came in, and the Brier score (lower is better)."""
    rows = [r for r in rows if r.get('ai_p') is not None and r.get('p') is not None and r.get('won') is not None
            and abs(r['ai_p'] - r['p']) >= 0.005]
    n = len(rows)
    if not n:
        return dict(n=0)
    br = lambda k: sum((r[k] - (1.0 if r['won'] else 0.0)) ** 2 for r in rows) / n
    # sides each one favored (chance >= 50%) and how they did; flips = the AI moved a side across 50%
    pl = [r for r in rows if r['p'] >= 0.5]; ai = [r for r in rows if r['ai_p'] >= 0.5]
    fl = [r for r in rows if (r['p'] >= 0.5) != (r['ai_p'] >= 0.5)]
    up = [r for r in rows if r['ai_p'] > r['p']]
    return dict(n=n, brier_plain=round(br('p'), 4), brier_ai=round(br('ai_p'), 4),
                plain_n=len(pl), plain_won=sum(r['won'] for r in pl), ai_n=len(ai), ai_won=sum(r['won'] for r in ai),
                flips=len(fl), flips_ai_right=sum((r['ai_p'] >= 0.5) == bool(r['won']) for r in fl),
                raised=len(up), raised_won=sum(r['won'] for r in up),
                exp_plain=round(sum(r['p'] for r in rows) / n, 4), exp_ai=round(sum(r['ai_p'] for r in rows) / n, 4),
                actual=round(sum(r['won'] for r in rows) / n, 4))


def save_record(sport, rows, by_day=None, base='p'):
    os.makedirs(DIR, exist_ok=True)
    out = dict(sport=sport, base=base, made=dt.datetime.now(dt.timezone.utc).strftime('%Y-%m-%dT%H:%MZ'), all=summarize(rows))
    if by_day:
        out['days'] = {d: summarize(r) for d, r in sorted(by_day.items())}
    json.dump(out, open(os.path.join(DIR, f'record_{sport}.json'), 'w'), indent=1)
    return out


def record(sport):
    try:
        return json.load(open(os.path.join(DIR, f'record_{sport}.json')))
    except Exception:
        return None


def grade_logs(sport, logs, results, base='p'):
    """NHL/NBA shadow record from the board's pick logs. logs: {day: csv path} (the log the grader uses), results:
    {day: {leg id: 'win' | 'loss' | ...}}. Legs without an AI chance, pushes and voids are left out. base: the column the AI chance
    is compared with ('p' = the chance used; 'pm' = the model alone, for NBA where the chance used is the books')."""
    import pandas as pd
    by_day = {}
    for day, f in logs.items():
        try:
            L = pd.read_csv(f)
        except Exception:
            continue
        if 'ai_p' not in L or not L.ai_p.notna().any():
            continue
        res = results.get(day, {})
        for r in L[L.ai_p.notna()].itertuples():
            v = res.get(r.id)
            if v in ('win', 'loss'):
                by_day.setdefault(day, []).append(dict(p=float(getattr(r, base)), ai_p=float(r.ai_p), won=v == 'win'))
    return save_record(sport, [d for v in by_day.values() for d in v], by_day, base)
