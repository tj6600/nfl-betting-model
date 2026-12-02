"""NBA inputs for the AI read (airead.py): per game, ESPN's injury notes and team news, plus each rotation player's baseline
minutes (what the props model already uses) next to his last 3 games. NBA minutes are volatile, so this stays in shadow mode."""
import airead as AI

TO_ESPN = {'UTA': 'UTAH'}


def games(games_, FU, hist, out_names):
    """games_: the board's game rows (id, game, home, away, start, tip); FU: today's player rows (pid, name, team, game_id, m_ewm,
    start_prev, pts_proj...); hist: earlier player-games; out_names: {team: [names ruled out]}."""
    inj = None
    out = []
    for g in games_:
        def text(g=g):
            nonlocal inj
            inj = inj if inj is not None else AI.espn_injuries('nba')
            parts = [f"# NBA {g['game']}, tip-off {g['tip']} ET",
                     f"Model margin {g['home']} {g['margin']:+.1f}, model total {g['total']:.1f}."]
            for t in (g['away'], g['home']):
                et = TO_ESPN.get(t, t)
                parts.append(f'\n=== {t} ===')
                parts.append(AI.block('Injury report and beat-writer notes (ESPN)', AI.injuries_text(inj, et)))
                parts.append(AI.block('Team news, last 7 days (ESPN)', [f'- {x}' for x in AI.espn_news('nba', et)]))
                if out_names.get(t):
                    parts.append(f"Ruled out (the model already moves their production to teammates): {', '.join(out_names[t])}\n")
                rows = []
                q = FU[(FU.game_id == g['id']) & (FU.team == t)].sort_values('m_ewm', ascending=False)
                for x in q.itertuples():
                    l3 = hist[(hist.pid == x.pid) & hist.played].sort_values('date').tail(3)
                    l3s = '; '.join(f"{r.date[5:]}: {int(getattr(r, 'min'))} min, {int(r.pts)} pts" for r in l3.itertuples()) or 'none'
                    st = 'started last game' if x.start_prev == x.start_prev and x.start_prev else 'bench last game'
                    rows.append(f"- {x.name} ({x.pg}): baseline {x.m_ewm:.1f} minutes, {x.pts_proj:.1f} pts projected; {st}. Last 3: {l3s}")
                parts.append(AI.block('Players the model prices (baseline = minutes it already expects)', rows))
            parts.append('Only the players listed above can be adjusted. Return adjustments only where the information gives a concrete reason '
                         '(minutes limit, new starter, a teammate out or back, a coach comment). Do not re-adjust for players already ruled out above.')
            return '\n'.join(parts)
        out.append(dict(game=g['game'], start=g['start'], teams=[g['away'], g['home']], text=text))
    return out
