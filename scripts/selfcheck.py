"""Weekly self-check (Thomas, 2026-12-19: "we should be constantly improving our hit rates").

  python scripts/selfcheck.py

Reads every graded leg the boards have saved (NHL, NBA, NFL), and looks for two things a weekly refit of the models can't fix:
  1. Leg types that hit less (or more) often than the board said. Flagged only with 100+ graded legs, 3+ points off, at least
     2 standard errors, and the same direction in both the older and the newer half of the dates (so one bad week can't do it).
  2. How much to trust our model against the book. Each leg's chance is re-made as book + w x (model - book) for w = 0, 0.1 ... 1,
     scored by log loss. A new weight is suggested only when it beats the board's own chances in BOTH halves of the dates.
It also shows each week's hit rate against what the board said, so you can see whether hit rates are improving.
Nothing is changed automatically: findings go to odds_log/selfcheck/ and board/site/selfcheck.html for Thomas to approve.
No Odds API key, no credits: graded files only.
"""
import os, sys, glob, json, math, datetime as dt
import numpy as np, pandas as pd

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
LOG = os.path.join(ROOT, 'odds_log')
OUT = os.path.join(LOG, 'selfcheck')
MIN_N, MIN_GAP, MIN_Z = 100, 0.03, 2.0


def dec(a): return 1 + a / 100 if a > 0 else 1 + 100 / -a


def nhl():
    res = json.load(open(os.path.join(LOG, 'nhl', 'leg_results.json')))
    first = {}
    for f in sorted(glob.glob(os.path.join(LOG, 'nhl', 'picks', '*.csv'))):
        first.setdefault(os.path.basename(f).split('_')[0], f)   # the earliest log of each day (what the grader grades)
    rows = []
    for day, f in first.items():
        r = res.get(day)
        if not r: continue
        d = pd.read_csv(f); d['day'] = day; d['r'] = d.id.map(r); rows.append(d)
    d = pd.concat(rows)
    d = d[d.r.isin(['win', 'loss'])]
    alt = d.alt.astype(str).str.lower() == 'true'
    d['group'] = np.where(alt, d.kind, d.kind + ' ' + d.side.where(d.side.isin(['Over', 'Under']), 'pick'))
    return pd.DataFrame(dict(day=d.day, group=d.group, p=d.p, pm=d.pm, pb=d.pb, price=d.price, won=d.r == 'win',
                             flagged=d.flagged.astype(str).str.lower() == 'true'))


def nba():
    d = pd.read_csv(os.path.join(LOG, 'nba', 'graded_legs.csv'))
    d = d[d.result.isin(['win', 'loss'])]
    alt = d.alt.astype(str).str.lower() == 'true'
    d['group'] = np.where(alt, d.kind, d.kind + ' ' + d.side.where(d.side.isin(['Over', 'Under']), 'pick'))
    pb = d.p   # NBA chances are the book's own (no-vig) since 2026-11-24; gap = model - book
    return pd.DataFrame(dict(day=d.day, group=d.group, p=d.p, pm=(pb + d.gap).clip(0.01, 0.99), pb=pb, price=d.price,
                             won=d.result == 'win', flagged=d.flagged.astype(str).str.lower() == 'true'))


def nfl():
    out = []
    y = os.path.join(LOG, 'yards_graded.csv')
    if os.path.exists(y):
        d = pd.read_csv(y); d = d[d.result.isin(['Won', 'Lost'])]
        out.append(pd.DataFrame(dict(day=d.season.astype(str) + '_wk' + d.week.astype(int).map('{:02d}'.format), group=d.market + ' ' + d.side,
                                     p=d.model_prob, pm=d.model_only, pb=d.market_prob, price=d.price.fillna(-110), won=d.result == 'Won', flagged=False)))
    t = os.path.join(LOG, 'td_graded.csv')
    if os.path.exists(t):
        d = pd.read_csv(t); d = d[d.result.isin(['Won', 'Lost']) & (d.category != 'Check role')]
        w = 0.5 * ((d.book_prob - 0.03) / 0.22).clip(0.4, 1)   # the board's TD blend (scripts/td_board.py)
        out.append(pd.DataFrame(dict(day=d.season.astype(str) + '_wk' + d.week.astype(int).map('{:02d}'.format), group='Anytime TD ' + d.category,
                                     p=d.book_prob + w * (d.model_prob - d.book_prob), pm=d.model_prob, pb=d.book_prob,
                                     price=d.best_price.map(lambda v: v if v < 0 or v >= 100 else 100), won=d.result == 'Won', flagged=False)))
    return pd.concat(out) if out else pd.DataFrame()


def ll(p, y):
    p = np.clip(np.asarray(p, float), 0.01, 0.99); y = np.asarray(y, float)
    return float(-(y * np.log(p) + (1 - y) * np.log(1 - p)).mean())


def halves(d):
    days = sorted(d.day.unique()); cut = days[len(days) // 2] if len(days) > 1 else None
    return (d[d.day < cut], d[d.day >= cut]) if cut else (d, d.iloc[:0])


def groups(d):
    out = []
    for g, x in d.groupby('group'):
        n = len(x)
        if n < 30: continue
        hit, said = x.won.mean(), x.p.mean()
        be = (1 / x.price.map(dec)).mean(); roi = (x.won * x.price.map(dec)).mean() - 1
        z = (hit - said) / math.sqrt(max(said * (1 - said), 1e-6) / n)
        a, b = halves(x)
        same = len(a) >= 20 and len(b) >= 20 and np.sign(a.won.mean() - a.p.mean()) == np.sign(b.won.mean() - b.p.mean()) == np.sign(hit - said)
        flag = n >= MIN_N and abs(hit - said) >= MIN_GAP and abs(z) >= MIN_Z and same
        out.append(dict(group=g, n=n, hit=round(hit, 4), said=round(said, 4), breakeven=round(be, 4), roi=round(roi, 4), z=round(z, 2),
                        halves=[round(a.won.mean() - a.p.mean(), 4) if len(a) else None, round(b.won.mean() - b.p.mean(), 4) if len(b) else None],
                        flag=('over' if hit < said else 'under') if flag else '', losing=bool(n >= MIN_N and roi < -0.08 and same and hit < be)))
    return sorted(out, key=lambda r: -r['n'])


def trust(d):
    x = d.dropna(subset=['pm', 'pb'])
    x = x[(x.pm - x.pb).abs() > 1e-6]
    if len(x) < MIN_N: return None
    ws = [round(i / 10, 1) for i in range(11)]
    score = lambda s: {w: ll(s.pb + w * (s.pm - s.pb), s.won) for w in ws}
    a, b = halves(x)
    all_, sa, sb = score(x), score(a), score(b)
    best = min(all_, key=all_.get)
    board = ll(x.p, x.won); ba, bb = ll(a.p, a.won), ll(b.p, b.won)
    ok = sa[best] < ba - 0.002 and sb[best] < bb - 0.002
    return dict(n=len(x), board=round(board, 4), best_w=best, best=round(all_[best], 4), by_w={str(w): round(v, 4) for w, v in all_.items()},
                halves=[round(sa[best] - ba, 4), round(sb[best] - bb, 4)], suggest=bool(ok))


def weekly(d, sport):
    key = d.day if sport == 'nfl' else pd.to_datetime(d.day).dt.to_period('W-MON').astype(str).str[:10]   # NBA/NHL: weeks starting Tuesday
    w = d.assign(k=key).groupby('k').agg(n=('won', 'size'), hit=('won', 'mean'), said=('p', 'mean'))
    return [dict(week=k, n=int(r.n), hit=round(r.hit, 4), said=round(r.said, 4)) for k, r in w.iterrows()]


def run():
    rep = dict(made=dt.datetime.now(dt.timezone.utc).strftime('%Y-%m-%dT%H:%MZ'), sports={})
    for sport, f in [('nhl', nhl), ('nba', nba), ('nfl', nfl)]:
        try: d = f()
        except Exception as e: rep['sports'][sport] = dict(error=str(e)); continue
        if d.empty: continue
        sug = d[~d.flagged]
        rep['sports'][sport] = dict(n=len(d), days=[str(d.day.min()), str(d.day.max())], groups=groups(sug), trust=trust(sug), weekly=weekly(sug, sport),
                                    trust_by={g: t for g, x in sug.groupby('group') if (t := trust(x)) and t['suggest']})
    os.makedirs(OUT, exist_ok=True)
    json.dump(rep, open(os.path.join(OUT, 'report.json'), 'w'), indent=1)
    open(os.path.join(ROOT, 'board', 'site', 'selfcheck.html'), 'w').write(page(rep))
    return rep


SPORT = {'nhl': 'NHL', 'nba': 'NBA', 'nfl': 'NFL'}


def findings(s):
    out, said = [], set()
    flagged = {g['group'] for g in s['groups'] if g['flag']}
    for g in s['groups']:
        twin = g['group'][:-5] + 'Under' if g['group'].endswith(' Over') else g['group'][:-5] + 'Over' if g['group'].endswith('Under') else None
        if g['flag'] and twin in said: continue   # both sides of one line: the Over being under-rated IS the Under being over-rated
        if g['flag']: said.add(g['group'])
        if g['flag'] == 'over':
            out.append(f"<b>{g['group']}</b> hit {g['hit']:.0%} where the board said {g['said']:.0%} ({g['n']} legs, both halves of the dates). "
                       f"Suggested fix: lower these chances or keep them out of suggestions" + (f" (and the other side, {twin}, is under-rated)." if twin in flagged else "."))
        elif g['flag'] == 'under':
            out.append(f"<b>{g['group']}</b> hit {g['hit']:.0%}, more than the {g['said']:.0%} the board said ({g['n']} legs, both halves). "
                       f"The board is too cautious here; these may deserve more weight" + (f" (and the other side, {twin}, is over-rated)." if twin in flagged else "."))
        if g['losing'] and g['flag'] != 'over':
            out.append(f"<b>{g['group']}</b> loses money: {g['roi']:+.0%} ROI, hitting {g['hit']:.0%} against a {g['breakeven']:.0%} break-even ({g['n']} legs).")
    t = s.get('trust')
    if t and t['suggest']:
        out.append(f"Trust in our model vs the book: <b>{t['best_w']:.0%} model</b> scored better than the board's current chances in both halves "
                   f"(log loss {t['best']:.4f} vs {t['board']:.4f}, {t['n']} legs).")
    for g, t in (s.get('trust_by') or {}).items():
        out.append(f"<b>{g}</b>: {t['best_w']:.0%} model would beat the board's chances in both halves ({t['n']} legs).")
    return out


def page(rep):
    css = """body{font:15px/1.45 "Source Sans 3","Segoe UI",system-ui,sans-serif;background:#f5f7f4;color:#18211b;margin:0}
.w{max-width:900px;margin:0 auto;padding:20px 16px 48px}h1,h2{font-family:"Archivo Narrow","Arial Narrow",sans-serif;margin:.2em 0}
h1{font-size:34px}h2{font-size:24px;margin-top:28px;text-transform:uppercase;letter-spacing:.02em}.muted{color:#5d6b61}
.card{background:#fff;border:1px solid #dde3dd;border-radius:10px;padding:12px 14px;margin:10px 0}ul{margin:.3em 0;padding-left:1.2em}li{margin:.3em 0}
table{border-collapse:collapse;width:100%;font-variant-numeric:tabular-nums;font-size:14px}th,td{padding:5px 8px;border-bottom:1px solid #dde3dd;text-align:right;white-space:nowrap}
th:first-child,td:first-child{text-align:left}th{font-size:12px;color:#5d6b61;text-transform:uppercase}.neg{color:#b03a2e;font-weight:600}.pos{color:#1f6b3a;font-weight:600}
.tw{overflow-x:auto}@media(prefers-color-scheme:dark){body{background:#0f1511;color:#e6ece7}.card{background:#161e18;border-color:#27322a}th,td{border-color:#27322a}.muted,th{color:#95a399}}"""
    h = [f'<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex, nofollow">'
         f'<title>Weekly self-check</title><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Archivo+Narrow:wght@600;700&family=Source+Sans+3:wght@400;600&display=swap"><style>{css}</style></head><body><div class="w">'
         f'<p><a href="index.html">← back to the boards</a></p><h1>Weekly self-check</h1>'
         f'<p class="muted">Run {rep["made"]} UTC on every graded leg so far. The models already refit on new games every run; this checks the settings on top of them '
         f'(which leg types to trust, and how much to trust our model against the book). Nothing changes until Thomas approves it.</p>']
    for sport, s in rep['sports'].items():
        h.append(f'<h2>{SPORT[sport]}</h2>')
        if 'error' in s: h.append(f'<p class="muted">Skipped: {s["error"]}</p>'); continue
        h.append(f'<p class="muted">{s["n"]:,} graded legs, {s["days"][0]} to {s["days"][1]} (flagged roles left out).</p>')
        f = findings(s)
        h.append('<div class="card"><b>Findings</b><ul>' + (''.join(f'<li>{x}</li>' for x in f) if f else '<li>Nothing passes the bar this week: no leg type is far enough off, often enough, in both halves of the dates.</li>') + '</ul></div>')
        wk = s['weekly'][-8:]
        h.append('<div class="card tw"><b>Hit rate by week</b><table><tr><th>Week of</th><th>Legs</th><th>Hit</th><th>Board said</th><th>Diff</th></tr>' +
                 ''.join(f'<tr><td>{w["week"]}</td><td>{w["n"]}</td><td>{w["hit"]:.1%}</td><td>{w["said"]:.1%}</td><td class="{"pos" if w["hit"] >= w["said"] else "neg"}">{(w["hit"] - w["said"]) * 100:+.1f}</td></tr>' for w in wk) + '</table></div>')
        h.append('<div class="card tw"><b>By leg type</b><table><tr><th>Leg type</th><th>Legs</th><th>Hit</th><th>Said</th><th>Break-even</th><th>ROI</th></tr>' +
                 ''.join(f'<tr><td>{g["group"]}{" ⚑" if g["flag"] or g["losing"] else ""}</td><td>{g["n"]}</td><td>{g["hit"]:.1%}</td><td>{g["said"]:.1%}</td><td>{g["breakeven"]:.1%}</td><td class="{"pos" if g["roi"] >= 0 else "neg"}">{g["roi"]:+.1%}</td></tr>' for g in s['groups']) + '</table></div>')
        t = s.get('trust')
        if t: h.append(f'<p class="muted">Model vs book trust: the board scores {t["board"]:.4f} (log loss, lower is better) on {t["n"]:,} legs with both chances; the best mix is {t["best_w"]:.0%} model at {t["best"]:.4f}.</p>')
    h.append('<p class="muted">⚑ = flagged. A flag needs 100+ legs, 3+ points off what the board said, at least 2 standard errors, and the same direction in the older and newer half of the dates. Tracking only, not betting advice.</p></div></body></html>')
    return '\n'.join(h)


if __name__ == '__main__':
    r = run()
    for sport, s in r['sports'].items():
        if 'error' in s: print(sport, 'error', s['error']); continue
        print(f"{sport}: {s['n']} legs; findings:"); [print('  -', x.replace('<b>', '').replace('</b>', '')) for x in findings(s)]
