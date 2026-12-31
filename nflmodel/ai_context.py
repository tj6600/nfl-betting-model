"""NFL inputs for the AI read (airead.py): per game, ESPN's injury notes, team news and depth chart, plus each regular's
baseline carries/targets (what the yards model already uses) next to his last 3 games and snap share."""
import numpy as np, pandas as pd
import airead as AI

ESPN_TEAM = {'WAS': 'WSH', 'LA': 'LAR'}   # nflverse -> ESPN abbreviations


def _start_utc(g):
    t = g.gametime if isinstance(g.gametime, str) else '13:00'
    return pd.Timestamp(f'{pd.Timestamp(g.gameday).date()} {t}').tz_localize('America/New_York').tz_convert('UTC').strftime('%Y-%m-%dT%H:%M:%SZ')


def last3(hist, season):
    """{pid: [(week, carries, targets, carry share, target share), ...]} for each player's last 3 games this season."""
    h = hist[hist.season == season].copy()
    tm = h.groupby(['game_id', 'posteam'])[['carries', 'targets']].transform('sum')
    h['c_sh'] = h.carries / tm.carries.clip(lower=1); h['t_sh'] = h.targets / tm.targets.clip(lower=1)
    h = h.sort_values('gameday')
    out = {}
    for pid, g in h.groupby('pid'):
        out[pid] = [(int(r.week), int(r.carries), int(r.targets), r.c_sh, r.t_sh) for r in g.tail(3).itertuples()]
    return out


def games(P, target, hist, season, week, lines=None):
    """The game list airead.ensure() takes for this NFL week."""
    L3 = last3(hist, season)
    inj = None
    out = []
    for g in target.itertuples():
        if g.result == g.result:   # already final
            continue
        game = f'{g.away_team} @ {g.home_team}'

        def text(g=g, game=game):
            nonlocal inj
            inj = inj if inj is not None else AI.espn_injuries('nfl')
            parts = [f'# NFL {season} week {week}: {game}, kickoff {g.gameday:%a %b %d} {g.gametime} ET']
            if lines is not None:
                ln = lines[lines.game_id == g.game_id]
                if len(ln):
                    x = ln.iloc[0]
                    parts.append(f'Betting line: {g.home_team} {-float(x.spread_line):+g} (spread), total {float(x.total_line):g}.')
            for t in (g.away_team, g.home_team):
                et = ESPN_TEAM.get(t, t)
                parts.append(f'\n=== {t} ===')
                parts.append(AI.block('Injury report and beat-writer notes (ESPN)', AI.injuries_text(inj, et, ('QB', 'RB', 'WR', 'TE', 'FB'))))
                parts.append(AI.block('Team news, last 7 days (ESPN)', [f'- {x}' for x in AI.espn_news('nfl', et)]))
                dc = AI.espn_depth_nfl(et)
                parts.append(AI.block('Depth chart (ESPN)', [f'- {p}: {", ".join(dc[p])}' for p in ('QB', 'RB', 'WR', 'TE') if dc.get(p)]))
                rows = []
                q = P[(P.posteam == t) & P.position.isin(['RB', 'WR', 'TE']) & ((P.h_carries >= 2) | (P.h_targets >= 1.5))]
                for r in q.sort_values(['position', 'h_carries', 'h_targets'], ascending=[True, False, False]).itertuples():
                    l3 = L3.get(r.pid, [])
                    l3s = '; '.join(f'wk{w}: {c} car ({cs:.0%}), {tg} tgt ({ts:.0%})' for w, c, tg, cs, ts in l3) or 'no games this season'
                    snap = getattr(r, 'h_snap', np.nan); ls = getattr(r, 'last_snap', np.nan)
                    sn = f', snaps {snap:.0%} avg / {ls:.0%} last game' if snap == snap and ls == ls else ''
                    flag = ' [missed his team\'s last game]' if getattr(r, 'missed_last', 0) >= 1 else ''
                    rows.append(f'- {r.full_name} ({r.position}): baseline {r.h_carries:.1f} carries, {r.h_targets:.1f} targets a game{sn}{flag}. Last 3: {l3s}')
                parts.append(AI.block('Players the model prices (baseline = recency-weighted share it already uses)', rows))
            parts.append('Only the players listed under "Players the model prices" can be adjusted. Return adjustments only where the information above gives a concrete reason.')
            return '\n'.join(parts)
        out.append(dict(game=game, start=_start_utc(g), teams=[g.away_team, g.home_team], text=text))
    return out
