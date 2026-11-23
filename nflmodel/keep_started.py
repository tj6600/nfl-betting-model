"""Keep a week's picks for games that have already kicked off when the week's picks files are written again.

td_picks.py and yards_picks.py rewrite odds_log/picks/<season>_wk<NN>_*.csv from the newest odds pull. A pull made
after a game has started (the Saturday props refresh, after Thursday night) has no lines for that game, so a plain
rewrite dropped its picks, and td_grade.py then erased their graded results (week 11: IND @ HOU, 4 TD picks and
1 receptions pick, found 2026-11-22). Rows for started games are now taken from the file as it was, and the new
rows for those games are thrown away, so a pick made before kickoff never changes or disappears afterwards.
"""
import os
import pandas as pd


def started_games(season, week, now=None):
    from nflmodel import record as REC
    try:
        return REC.started(season, week, now)
    except Exception as e:   # never block a picks run over this; worst case it behaves as before
        print('started games unknown, writing picks as they are:', e)
        return set()


def merge(path, new, gone, col='game'):
    """new rows for games not yet started + the existing file's rows for games in `gone`."""
    if not gone or not os.path.exists(path):
        return new
    try:
        old = pd.read_csv(path)
    except pd.errors.EmptyDataError:
        return new
    if col not in old.columns or col not in new.columns:
        return new
    kept = old[old[col].isin(gone)]
    if len(kept):
        print(f'{os.path.basename(path)}: kept {len(kept)} rows from games already started ({", ".join(sorted(set(kept[col])))})')
    return pd.concat([new[~new[col].isin(gone)], kept], ignore_index=True)


def merge_books(path, new, old_parent, gone, col='game'):
    """Per-book price files have no game column: keep the old rows of players whose (old) parent rows are started games."""
    if not gone or old_parent is None or not os.path.exists(path) or col not in old_parent.columns:
        return new
    try:
        old = pd.read_csv(path)
    except pd.errors.EmptyDataError:
        return new
    pids = set(old_parent[old_parent[col].isin(gone)].pid)
    if not pids:
        return new
    return pd.concat([new[~new.pid.isin(pids)], old[old.pid.isin(pids)]], ignore_index=True)


def read(path):
    try:
        return pd.read_csv(path) if os.path.exists(path) else None
    except pd.errors.EmptyDataError:
        return None
