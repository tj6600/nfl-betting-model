"""NHL inputs for the AI read (airead.py): per game, ESPN's injury notes and team news, the projected/confirmed goalies,
and each skater's baseline (projected shots, recent ice time, power-play shot attempts) next to his last 3 games."""
import airead as AI

TO_ESPN = {'NJD': 'NJ', 'TBL': 'TB', 'LAK': 'LA', 'SJS': 'SJ'}   # our abbreviations -> ESPN's (injuries, news)


def games(G, up, goalies_st, hist_sk, hist_g, notes):
    """G: the board's game rows (id, game, home, away, start); up: skater rows for today; goalies_st: goalie rows for today."""
    inj = None
    out = []
    for g in G:
        def text(g=g):
            nonlocal inj
            inj = inj if inj is not None else AI.espn_injuries('nhl')
            parts = [f"# NHL {g['game']}, puck drop {g['tip']} ET"]
            if g.get('line_total'): parts.append(f"Total goals line {g['line_total']:g}; model win chance {g['home']} {g['p_home']:.0%}.")
            for t in (g['away'], g['home']):
                et = TO_ESPN.get(t, t)
                parts.append(f'\n=== {t} ===')
                parts.append(AI.block('Injury report and beat-writer notes (ESPN)', AI.injuries_text(inj, et)))
                parts.append(AI.block('Team news, last 7 days (ESPN)', [f'- {x}' for x in AI.espn_news('nhl', et)]))
                gk = notes.get((g['id'], t), {})
                gr = []
                for x in goalies_st[(goalies_st.game_id == g['id']) & (goalies_st.team == t)].itertuples():
                    l3 = hist_g[hist_g.player_id == x.player_id].tail(3)
                    l3s = '; '.join(f"{r.game_date[5:]}: {int(r.saves)} saves on {int(r.shots_against)}" for r in l3.itertuples()) or 'none'
                    gr.append(f"- {x.full_name} (G): {'CONFIRMED starter' if gk.get('confirmed') else 'projected starter, NOT confirmed'}; baseline {x.mu:.1f} saves. Last 3 starts: {l3s}")
                parts.append(AI.block('Goalie the model prices', gr))
                rows = []
                q = up[(up.game_id == g['id']) & (up.team == t)].sort_values('mu', ascending=False)
                for x in q.itertuples():
                    l3 = hist_sk[hist_sk.player_id == x.player_id].tail(3)
                    l3s = '; '.join(f"{r.game_date[5:]}: {r.toi:.0f} min, {int(r.sog)} SOG" for r in l3.itertuples()) or 'none'
                    rows.append(f"- {x.full_name} ({'D' if x.position == 'D' else 'F'}): baseline {x.mu:.1f} shots on goal, {x.s_toi:.1f} min ice time, "
                                f"{x.l_pp_cf:.2f} power-play shot attempts a game. Last 3: {l3s}")
                parts.append(AI.block('Skaters the model prices (baseline = what it already expects)', rows))
            parts.append('Only the players listed above can be adjusted. Return adjustments only where the information gives a concrete reason '
                         '(goalie not starting, line or power-play unit change, a teammate out or back, a minutes limit).')
            return '\n'.join(parts)
        out.append(dict(game=g['game'], start=g['start'], teams=[g['away'], g['home']], text=text))
    return out
