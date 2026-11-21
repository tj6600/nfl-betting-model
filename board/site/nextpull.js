// Next pull countdown (Thomas, 2026-11-21): each page shows when its next scheduled update pulls new lines, counting down.
// The times mirror the project's scheduled runs (Eastern time). Keep them in step when a run's schedule changes.
// A run takes a few minutes, so the page itself updates a few minutes after the time shown.
(function () {
  // [days of week (0 = Sun), hour, minute, what the run does]
  const EVERY = [0, 1, 2, 3, 4, 5, 6];
  const NFL = [
    [[1], 13, 23, 'DraftKings openers, props and picks'],
    [[6], 13, 37, 'DraftKings props refresh, injuries and depth charts'],
  ];
  const NFL_MINOR = [   // board updates that don't pull new DraftKings prices
    [[0], 11, 40, 'game-day injury check'],
    [[0], 15, 2, 'late-game injury check'],
    [[0, 1], 18, 57, 'night-game injury check'],
  ];
  const NHL = [[EVERY, 16, 13, 'DraftKings shots, saves and game lines']];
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
    bank: { main: NFL.concat(NHL, CFB), label: 'Next board update' },
  };
  const file = (location.pathname.split('/').pop() || 'index.html').toLowerCase();
  const sport = { 'index.html': 'nfl', '': 'nfl', 'nhl.html': 'nhl', 'cfb.html': 'cfb', 'tennis.html': 'tennis', 'bank.html': 'bank' }[file];
  if (!sport) return;
  const P = PAGES[sport];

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
  const when = (t) => new Date(t).toLocaleString('en-US', { timeZone: TZ, weekday: 'short', hour: 'numeric', minute: '2-digit' }) + ' ET';
  const left = (ms) => {
    const m = Math.max(0, Math.round(ms / 60000)), d = Math.floor(m / 1440), h = Math.floor((m % 1440) / 60), mm = m % 60;
    return d ? `${d}d ${h}h` : h ? `${h}h ${mm}m` : `${mm}m`;
  };

  const css = `.nextpull{display:inline-flex;flex-wrap:wrap;align-items:baseline;gap:4px 10px;margin-top:10px;padding:6px 12px;border:1px solid var(--line);
border-radius:12px;font-size:13px;color:var(--muted);background:var(--panel)}.nextpull b{color:var(--ink);font-variant-numeric:tabular-nums}
.nextpull .np-dot{width:8px;height:8px;border-radius:50%;background:var(--turf,#2e7d4f);align-self:center}.nextpull .np-minor{flex-basis:100%;font-size:12px}`;
  function mount() {
    const head = document.querySelector('.wrap > header');
    if (!head) return;
    const st = document.createElement('style'); st.textContent = css; document.head.append(st);
    const box = document.createElement('div'); box.className = 'nextpull'; box.setAttribute('role', 'status'); box.setAttribute('aria-live', 'off');
    head.append(box);
    const draw = () => {
      const now = Date.now(), n = next(P.main, now);
      if (!n) { box.hidden = true; return; }
      box.replaceChildren();
      const dot = document.createElement('span'); dot.className = 'np-dot';
      const lab = document.createElement('span'); lab.textContent = (P.label || 'Next pull') + ' in';
      const b = document.createElement('b'); b.textContent = left(n.t - now);
      const w = document.createElement('span'); w.textContent = `${when(n.t)} · ${n.what}`;
      box.append(dot, lab, b, w);
      const mn = P.minor && next(P.minor, now);
      if (mn && mn.t < n.t) { const s = document.createElement('span'); s.className = 'np-minor'; s.textContent = `Before that: ${mn.what}, ${when(mn.t)} (no new prices)`; box.append(s); }
      box.title = 'The page updates a few minutes after this time.';
    };
    draw(); setInterval(draw, 30000);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount); else mount();
  window.NextPull = { next, etToUtc, PAGES };
})();
