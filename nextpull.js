// Next pull countdown (Thomas, 2026-11-21): each page shows when its next scheduled update pulls new lines, counting down.
// The times mirror the project's scheduled runs (Eastern time). Keep them in step when a run's schedule changes.
// A run takes a few minutes, so the page itself updates a few minutes after the time shown.
(function () {
  // [days of week (0 = Sun), hour, minute, what the run does]
  const EVERY = [0, 1, 2, 3, 4, 5, 6];
  const NFL = [
    [[1], 13, 23, 'openers, props and picks'],
    [[6], 13, 37, 'props refresh, injuries and depth charts'],
  ];
  const NFL_MINOR = [   // board updates that don't pull new DraftKings prices
    [[0], 11, 40, 'game-day injury check'],
    [[0], 15, 2, 'late-game injury check'],
    [[0, 1], 18, 57, 'night-game injury check'],
  ];
  const NHL = [[EVERY, 16, 13, 'shots, saves and game lines']];
  const NBA = [[EVERY, 14, 47, 'game lines and alt ladders']];
  const CFB = [
    [[1, 2, 3, 4, 5], 14, 38, 'DraftKings lines from ESPN'],
    [[6], 8, 22, 'Saturday DraftKings lines from ESPN'],
    [[0], 19, 41, 'next week’s opening lines'],
  ];
  const TEN = [[EVERY, 7, 23, 'DraftKings match prices'], [EVERY, 17, 47, 'DraftKings match prices']];
  const PAGES = {
    nfl: { main: NFL, minor: NFL_MINOR },
    nhl: { main: NHL },
    cfb: { main: CFB },
    tennis: { main: TEN },
    nba: { main: NBA },
    bank: { main: NFL.concat(NHL, CFB), label: 'Next board update' },
  };
  // Stale-page banner (Thomas, 2026-11-28): which runs rebuild each page. Bank Builder and Multi-sport are rebuilt after
  // every board push, so they're as stale as the newest board run that didn't come through.
  const STALE = {
    nfl: NFL.concat(NFL_MINOR), nba: NBA, nhl: NHL, cfb: CFB, tennis: TEN,
    bank: NFL.concat(NFL_MINOR, NBA, NHL, CFB, TEN), multi: NFL.concat(NFL_MINOR, NBA, NHL),
  };
  // Cloudflare Pages serves nhl.html as /nhl (Render keeps the .html), so both spellings map to the same page
  let file = (location.pathname.split('/').pop() || 'index.html').toLowerCase();
  if (file && !file.includes('.')) file += '.html';
  const sport = { 'index.html': 'nfl', '': 'nfl', 'nba.html': 'nba', 'nhl.html': 'nhl', 'cfb.html': 'cfb', 'tennis.html': 'tennis', 'bank.html': 'bank', 'multi.html': 'multi' }[file];
  if (!sport) return;
  const P = PAGES[sport];   // undefined for Multi-sport: stale banner only, no countdown

  const TZ = 'America/New_York';
  const parts = (t) => Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: TZ, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', weekday: 'short' })
    .formatToParts(new Date(t)).map((x) => [x.type, x.value]));
  const offset = (t) => { const p = parts(t); return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute) - Math.floor(t / 60000) * 60000; };
  // UTC time of an Eastern wall-clock time (handles daylight saving)
  const etToUtc = (y, m, d, h, mi) => { const g = Date.UTC(y, m - 1, d, h, mi); let u = g - offset(g); u = g - offset(u); return u; };
  const WD = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  function next(list, now) {
    let best = null;
    const p = parts(now);
    for (let k = 0; k <= 7; k++) {
      const base = Date.UTC(+p.year, +p.month - 1, +p.day + k, 12);   // noon UTC that day, to read its date
      const q = new Date(base), y = q.getUTCFullYear(), m = q.getUTCMonth() + 1, d = q.getUTCDate();
      const wd = (WD[p.weekday] + k) % 7;
      for (const [days, h, mi, what] of list) {
        if (!days.includes(wd)) continue;
        const t = etToUtc(y, m, d, h, mi);
        if (t > now && (!best || t < best.t)) best = { t, what };
      }
      if (best) return best;
    }
    return best;
  }
  // the most recent scheduled run at or before `now` (looks back up to 8 days)
  function prev(list, now) {
    const p = parts(now);
    for (let k = 0; k <= 8; k++) {
      let best = null;
      const base = Date.UTC(+p.year, +p.month - 1, +p.day - k, 12);
      const q = new Date(base), y = q.getUTCFullYear(), m = q.getUTCMonth() + 1, d = q.getUTCDate();
      const wd = ((WD[p.weekday] - k) % 7 + 7) % 7;
      for (const [days, h, mi, what] of list) {
        if (!days.includes(wd)) continue;
        const t = etToUtc(y, m, d, h, mi);
        if (t <= now && (!best || t > best.t)) best = { t, what };
      }
      if (best) return best;
    }
    return null;
  }
  const when = (t) => new Date(t).toLocaleString('en-US', { timeZone: TZ, weekday: 'short', hour: 'numeric', minute: '2-digit' }) + ' ET';
  const left = (ms) => {
    const m = Math.max(0, Math.round(ms / 60000)), d = Math.floor(m / 1440), h = Math.floor((m % 1440) / 60), mm = m % 60;
    return d ? `${d}d ${h}h` : h ? `${h}h ${mm}m` : `${mm}m`;
  };

  const css = `.nextpull{display:inline-flex;flex-wrap:wrap;align-items:baseline;gap:4px 10px;margin-top:10px;padding:6px 12px;border:1px solid var(--line);
border-radius:12px;font-size:13px;color:var(--muted);background:var(--panel)}.nextpull b{color:var(--ink);font-variant-numeric:tabular-nums}
.nextpull .np-dot{width:8px;height:8px;border-radius:50%;background:var(--turf,#2e7d4f);align-self:center}.nextpull .np-minor{flex-basis:100%;font-size:12px}.nextpull[hidden]{display:none}.nextpull .np-row{display:contents}
.nextpull.np-has-live{display:flex;max-width:640px}.np-live{flex-basis:100%;display:flex;flex-wrap:wrap;align-items:center;gap:6px 8px;margin-top:4px;padding-top:8px;border-top:1px solid var(--line)}
.np-live[hidden]{display:none}.np-live>b{color:var(--ink);font-size:13px}.np-live select{font:13px var(--body,sans-serif);color:var(--ink);background:var(--bg,#fff);border:1px solid var(--line);border-radius:8px;padding:6px 8px;max-width:100%}
.np-live button{font:600 13px var(--body,sans-serif);color:var(--ink);background:var(--bg,#fff);border:1px solid var(--line);border-radius:8px;padding:6px 11px;cursor:pointer}.np-live button:disabled{opacity:.55;cursor:default}
.np-live .np-say{flex-basis:100%;font-size:12px;line-height:1.4}.np-live .np-cr{flex-basis:100%;font-size:12px;line-height:1.4;font-weight:600}.np-live .np-cr:empty{display:none}
.np-live .np-all{flex-basis:100%;display:flex;flex-wrap:wrap;align-items:center;gap:6px 8px}.np-live .np-ok{display:flex;gap:8px}.np-live .np-yes{background:var(--ink);color:var(--bg,#fff);border-color:var(--ink)}`;
  // How late a run may be before the page counts as stale: runs take a few minutes and the host redeploys after the push.
  const GRACE = 75 * 60000;
  const builtMeta = document.querySelector('meta[name="gg-built"]');
  const built = builtMeta ? Date.parse(builtMeta.content) : NaN;
  const ago = (ms) => { const h = Math.round(ms / 3600000); return h < 1 ? 'under an hour' : h < 48 ? `${h} hour${h === 1 ? '' : 's'}` : `${Math.round(h / 24)} days`; };
  // null when the page is current; otherwise the scheduled run that should have updated it
  function staleness(now) {
    if (!STALE[sport] || isNaN(built)) return null;   // pages built before the stamp existed: no banner
    const r = prev(STALE[sport], now - GRACE);
    if (!r || built >= r.t - 120000) return null;     // built at or after that run started (2 min clock slack)
    return r;
  }
  const staleCss = `.stalebar{display:flex;gap:10px;align-items:flex-start;margin:0 0 14px;padding:10px 14px;border:1px solid var(--gold,#a86a00);
border-radius:12px;background:var(--gold-soft,#fbf0d9);color:var(--ink);font-size:14px;line-height:1.4}.stalebar b{font-weight:600}
.stalebar .sb-ico{flex:none;width:20px;height:20px;border-radius:50%;background:var(--gold,#a86a00);color:var(--bg,#fff);font:700 14px/20px var(--body,sans-serif);text-align:center}
.stalebar .sb-sub{display:block;color:var(--muted);font-size:13px;margin-top:2px}.stalebar[hidden]{display:none}`;
  function mountStale(head) {
    const st = document.createElement('style'); st.textContent = staleCss; document.head.append(st);
    const bar = document.createElement('div'); bar.className = 'stalebar'; bar.setAttribute('role', 'alert'); bar.hidden = true;
    head.before(bar);   // first thing under the sport menu
    const draw = () => {
      const now = Date.now(), r = staleness(now);
      if (!r) { bar.hidden = true; return; }
      bar.replaceChildren();
      const ico = document.createElement('span'); ico.className = 'sb-ico'; ico.textContent = '!'; ico.setAttribute('aria-hidden', 'true');
      const txt = document.createElement('div');
      const b = document.createElement('b'); b.textContent = 'This page isn’t up to date.';
      const main = document.createTextNode(` It last updated ${when(built)} (${ago(now - built)} ago), and the ${when(r.t)} update (${r.what}) hasn’t come through.`);
      const sub = document.createElement('span'); sub.className = 'sb-sub';
      sub.textContent = 'Lines, prices, injuries and picks may have changed since. Check your sportsbook before you bet. The page fixes itself on the next update that goes through.';
      txt.append(b, main, sub); bar.append(ico, txt); bar.hidden = false;
    };
    draw(); setInterval(draw, 60000);
  }
  function mount() {
    const head = document.querySelector('.wrap > header');
    if (!head) return;
    mountStale(head);
    if (!P) return;
    const st = document.createElement('style'); st.textContent = css; document.head.append(st);
    const box = document.createElement('div'); box.className = 'nextpull'; box.setAttribute('role', 'status'); box.setAttribute('aria-live', 'off');
    // the countdown is redrawn every 30 s in its own row; the live-odds "Refresh odds" section (Thomas, 2026-11-30) sits
    // under it in the same card, drawn by the board's own script (window.GGLiveTop in board/app.js, board/nhl_app.js)
    const row = document.createElement('span'); row.className = 'np-row';
    const live = document.createElement('div'); live.className = 'np-live'; live.id = 'np-live'; live.hidden = true;
    box.append(row, live);
    head.append(box);
    const draw = () => {
      const now = Date.now(), n = next(P.main, now);
      if (!n) { row.replaceChildren(); row.hidden = true; box.hidden = live.hidden; return; }
      row.hidden = false; box.hidden = false;
      row.replaceChildren();
      const dot = document.createElement('span'); dot.className = 'np-dot';
      const lab = document.createElement('span'); lab.textContent = (P.label || 'Next pull') + ' in';
      const b = document.createElement('b'); b.textContent = left(n.t - now);
      const w = document.createElement('span'); w.textContent = `${when(n.t)} · ${n.what}`;
      row.append(dot, lab, b, w);
      const mn = P.minor && next(P.minor, now);
      if (mn && mn.t < n.t) { const s = document.createElement('span'); s.className = 'np-minor'; s.textContent = `Before that: ${mn.what}, ${when(mn.t)} (no new prices)`; row.append(s); }
      row.title = 'The page updates a few minutes after this time.';
    };
    draw(); setInterval(draw, 30000);
    if (typeof window.GGLiveTop === 'function') window.GGLiveTop();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount); else mount();
  window.NextPull = { next, prev, etToUtc, PAGES, STALE, staleness };
})();
