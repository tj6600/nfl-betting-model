// Parlays tab for the NBA and NHL boards (Thomas, 2026-12-22: "replicate NFL tab for NBA and NHL"). The slips are built and
// logged by the board run (daywin.py) and arrive in the page data as D.sug; this draws them the way the NFL Parlays tab does:
// one card per tip-off window, 2 or 3 legs, up to 3 options per size that share no leg, swiped left and right in a loop.
// GGW.parlays(box, cfg) and GGW.record(W) are called from board/nba_app.js and board/nhl_app.js.
(function () {
  const el = (tag, cls, txt) => { const e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; };
  const dec = (a) => (a > 0 ? 1 + a / 100 : 1 + 100 / -a);
  const am = (d) => (d >= 2 ? '+' + Math.round((d - 1) * 100) : String(Math.round(-100 / (d - 1))));
  const fo = (a) => (a > 0 ? '+' + a : String(a));
  const pct = (p) => Math.round(p * 100) + '%';
  const pct1 = (p) => (p * 100).toFixed(1) + '%';
  const SZ = {};
  const WIN = [['early', 'Early games'], ['main', '7-9 PM games'], ['late', 'Late games'], ['all', 'Whole slate']];

  // cfg: sport, sug (D.sug), games (D.games: game, start, tip), leg(id) -> page leg or null, label(leg, cls) -> element,
  // book, link(legs) -> {url, n}, edit(ids), rerender()
  function parlays(box, cfg) {
    box.replaceChildren();
    const S = cfg.sug || {}, now = Date.now(), started = (g) => { const x = (cfg.games || []).find((y) => y.game === g); return x && x.start && Date.parse(x.start) <= now; };
    const inWin = (k, iso) => { if (k === 'all') return true; const h = +new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', hourCycle: 'h23' }).format(new Date(iso)); return k === 'early' ? h < 19 : k === 'main' ? h >= 19 && h < 21 : h >= 21; };
    const when = (gs) => { const ts = cfg.games.filter((g) => gs.includes(g.game)).map((g) => g.tip); return `${gs.length} game${gs.length === 1 ? '' : 's'} · ${ts.length ? ts[0] + ' ET' : ''}`; };
    const opts = (m) => {
      const o = {};
      for (const n of Object.keys((m && m.slips) || {})) {
        const xs = ((m.opts && m.opts[n]) || [m.slips[n]]).map((s, i) => ({ legs: s, p: ((m.osp && m.osp[n]) || [m.sp[n]])[i] }))
          .filter((x) => x.legs.every((L) => !started(L.game)));
        if (xs.length) o[n] = xs;
      }
      return Object.keys(o).length ? o : null;
    };
    const wrap = el('div', 'sgwrap'), grid = el('div', 'sggrid');
    if (S.cards) {   // Multi-sport (multi.py tab()): ready-made cards, one per sports choice, best combo first
      for (const cd of S.cards) {
        const o = {};
        for (const [n, xs] of Object.entries(cd.opts || {})) { const ok = xs.filter((x) => x.legs.every((L) => !L.start || Date.parse(L.start) > now)); if (ok.length) o[n] = ok; }
        const node = card(cfg, cd.title, cd.sub || '', Object.keys(o).length ? o : 'These games have started. New slips come with the next board update.', cd.key, cd.best);
        (cd.best ? wrap : grid).append(node);
      }
      wrap.append(grid);
      if (cfg.note) wrap.append(el('p', 'sgnote', cfg.note));
      box.append(wrap); return;
    }
    if (cfg.live) wrap.append(el('p', 'sgnote sglive', cfg.live));   // windows re-picked after a Refresh odds (liveSug)
    const act = active(cfg); if (act) wrap.append(act);
    const c = opts(S.combo);
    if (c) wrap.append(card(cfg, 'Best combo across windows', (S.combo.wins || []).map((k) => (WIN.find((w) => w[0] === k) || [k, k])[1]).join(' + '), c, 'combo', true));
    // Game parlays (Thomas, 2027-01-02: "parlays for each day/game"): every game not started has its own card (daywin.py 'gm:<game>')
    const gk = (cfg.games || []).filter((g) => g.start && !started(g.game) && opts(S['gm:' + g.game])).sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
    if (gk.length) {
      wrap.append(el('h3', 'sgsec', 'Each game'));
      const gg = el('div', 'sggrid');
      for (const g of gk) gg.append(card(cfg, g.game, when([g.game]), opts(S['gm:' + g.game]), 'gm:' + g.game));
      wrap.append(gg, el('h3', 'sgsec', 'Time windows'));
    }
    for (const [k, name] of WIN) {
      const gs = cfg.games.filter((g) => g.start && inWin(k, g.start)).map((g) => g.game);
      if (!gs.length) continue;
      const o = opts(S[k]);
      if (!o && gs.every(started) && act && act._keys.includes(k)) continue;   // its slips are in Live now
      grid.append(card(cfg, name, when(gs), o || (gs.every(started) ? 'All games in this window have started.' : 'No legs fit yet. Props may not be posted for these games.'), k));
    }
    if (!grid.children.length && !c) grid.append(el('p', 'sgempty', 'No games left tonight.'));
    wrap.append(grid);
    wrap.append(el('p', 'sgnote', 'Built from the likeliest bets on the board that are still fairly priced, by tip-off time (Eastern). Options never share a leg, a player or a game winner. Every option is logged before its window\'s first tip and graded in the Model record.'));
    box.append(wrap);
    if (act) poll(box, cfg.sport, cfg.active.look);
  }

  function card(cfg, title, sub, opts, key, best) {
    const c = el('section', 'sgcard' + (best ? ' best' : ''));
    const h = el('div', 'sghead'); h.append(el('h3', null, title), el('span', 'when', sub)); c.append(h);
    if (typeof opts === 'string') { c.append(el('p', 'sgempty', opts)); return c; }
    const ns = Object.keys(opts).map(Number), sk = cfg.sport + key;
    if (!(SZ[sk] in opts)) SZ[sk] = ns[0];
    if (ns.length > 1) {
      const sz = el('div', 'sgsize'); sz.setAttribute('aria-label', 'Number of legs');
      for (const n of ns) { const b = el('button', null, `${n} legs`); b.type = 'button'; b.setAttribute('aria-pressed', SZ[sk] === n); b.onclick = () => { SZ[sk] = n; cfg.rerender(); }; sz.append(b); }
      c.append(sz);
    }
    const list = opts[SZ[sk]], N = list.length;
    if (N === 1) { c.append(opt(cfg, list[0], 0, 1)); return c; }
    // swipe left/right in a loop (copies of the last and first option at the ends jump to the real one), or tap the dots
    const row = el('div', 'sgopts'), dots = el('div', 'sgdots');
    row.append(opt(cfg, list[N - 1], N, N)); list.forEach((x, i) => row.append(opt(cfg, x, i + 1, N))); row.append(opt(cfg, list[0], 1, N));
    const W = () => Math.max(1, row.clientWidth + 14);
    const go = (k, smooth) => row.scrollTo({ left: k * W(), behavior: smooth ? 'smooth' : 'instant' });
    const mark = (i) => [...dots.children].forEach((d, j) => d.setAttribute('aria-current', j === i));
    list.forEach((_, i) => { const d = el('button'); d.type = 'button'; d.setAttribute('aria-label', `Option ${i + 1}`); d.setAttribute('aria-current', i === 0); d.onclick = () => go(i + 1, true); dots.append(d); });
    let t = null;
    const settle = () => { const k = Math.round(row.scrollLeft / W()); if (k === 0) go(N, false); else if (k === N + 1) go(1, false); mark(((k - 1) % N + N) % N); };
    row.addEventListener('scroll', () => { mark(((Math.round(row.scrollLeft / W()) - 1) % N + N) % N); clearTimeout(t); t = setTimeout(settle, 140); }, { passive: true });
    if ('onscrollend' in window) row.addEventListener('scrollend', () => { clearTimeout(t); settle(); });
    requestAnimationFrame(() => go(1, false));
    new ResizeObserver(() => { if (!Math.round(row.scrollLeft / W())) go(1, false); }).observe(row);
    c.append(row, dots);
    return c;
  }

  function opt(cfg, x, no, of) {
    const c = el('div', 'sgopt');
    if (no) c.append(el('div', 'sgoptno', `Option ${no} of ${of} · swipe for more`));
    const ul = el('ul', 'sglegs'), live = [];
    for (const L of x.legs) {
      const pg = cfg.leg(L), li = el('li'), lg = el('div', 'lg');
      if (pg) live.push(pg);
      const g = (cfg.games || []).find((y) => y.game === L.game);
      lg.append(pg ? cfg.label(pg) : el('b', null, L.label), cfg.sub ? cfg.sub(L) : el('small', null, `${L.game}${g ? ' · ' + g.tip : ''}`));
      li.append(lg, el('span', 'ch', pct(L.p)), el('span', 'pr', fo(L.price)));
      if (cfg.prog && L.k) { const sl = el('div', 'lpslot'); sl.dataset.k = L.k; sl.dataset.g = L.game || ''; if (PROG[L.k]) sl.innerHTML = PROG[L.k]; li.append(sl); }
      ul.append(li);
    }
    c.append(ul);
    const d = x.legs.reduce((a, L) => a * dec(L.price), 1), sum = el('div', 'sgsum');
    for (const [k, v] of [['Chance', pct1(x.p)], ['Price', am(d)], ['$10 pays', '$' + (10 * d).toFixed(2)]]) { const b = el('div'); b.append(el('span', null, k), el('b', null, v)); sum.append(b); }
    c.append(sum);
    const sg = new Set(), dup = x.legs.some((L) => sg.has(L.game) || !sg.add(L.game));
    c.append(el('p', 'sgnote', `Priced at ${cfg.book}${dup ? `. Same-game legs: the chance counts how they move together, and ${cfg.book} prices same-game parlays its own way, so its app will show a different payout` : ''}.`));
    const acts = el('div', 'sgacts');
    const lk = live.length === x.legs.length && cfg.link ? cfg.link(live) : null;
    if (lk && lk.url && lk.n === live.length) { const a = el('a', null, `Open in ${cfg.book}`); a.href = lk.url; a.target = '_blank'; a.rel = 'noopener'; acts.append(a); }
    if (live.length === x.legs.length && cfg.edit) { const ed = el('button', null, 'Edit in builder'); ed.type = 'button'; ed.onclick = () => cfg.edit(x.legs.map((L) => L.id)); acts.append(ed); }
    if (acts.children.length && !cfg.prog) c.append(acts);
    return c;
  }

  // Live now (Thomas, 2026-12-30: "show active bets and their progress ... add it to the parlays tab"): once a window's games
  // start, its slips leave the cards above, so the slips the record logged for it (still waiting on a result) come back here
  // with each leg's count so far against its line from ESPN (head.html liveProgress / progHtml, free), updated every minute
  // while a game is on. Over legs fill toward the number they need, Under legs toward the number that loses them.
  // cfg.active: { slips (the record's logged slips), look(k) -> the leg's ESPN lookup row, started(game), names {key: title} }
  const PROG = {};
  let POLL = null;
  function active(cfg) {
    const A = cfg.active; if (!A || !A.slips) return null;
    if (!A.look) { const m = new Map(((A.pending && A.pending.legs) || []).map((l) => [l[0], l])); A.look = (k) => m.get(k); }
    if (!A.started) A.started = (g) => { const x = (cfg.games || []).find((y) => y.game === g); return !!(x && x.start && Date.parse(x.start) <= Date.now()); };
    const et = (d) => d.toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
    const now = new Date(), today = et(now), yday = et(new Date(now - 864e5));
    const early = +new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', hourCycle: 'h23' }).format(now) < 6;
    const fresh = (x) => !x.day || x.day === today || (early && x.day === yday);   // NBA/NHL: tonight's slips (late games run past midnight)
    const xs = A.slips.filter((x) => x.result === 'open' && fresh(x) && x.legs.some((L) => A.started(L.game)));
    if (!xs.length) return null;
    const by = {};
    for (const x of xs) {
      const o = ((by[x.key] ||= {})[x.n] ||= []);
      o.push({ opt: x.opt || 1, p: x.p, legs: x.legs.map((L) => Object.assign({ id: String(L.k || '').split('|').slice(1).join('|') }, L)) });
    }
    const order = ['combo', 'td', ...WIN.map((w) => w[0]), ...((A.order || []))];
    const keys = Object.keys(by).sort((a, b) => ((order.indexOf(a) + 1) || 99) - ((order.indexOf(b) + 1) || 99));
    if (!A.names && cfg.sug && cfg.sug.names) A.names = cfg.sug.names;
    const sec = el('div', 'sglivewrap'), h = el('div', 'sglivehead');
    h.append(el('h3', null, 'Live now'), el('span', 'when', 'Slips whose games have started · live from ESPN'));
    sec.append(h);
    const cl = Object.assign({}, cfg, { prog: true, link: null, edit: null });
    for (const k of keys) {
      const opts = {};
      for (const [n, l] of Object.entries(by[k])) opts[n] = l.sort((a, b) => a.opt - b.opt);
      sec.append(card(cl, (A.names || {})[k] || (WIN.find((w) => w[0] === k) || [k, k])[1], 'In progress', opts, 'live-' + k, false));
    }
    sec.append(el('p', 'lpnote sgnote', ''));
    sec._keys = keys;
    return sec;
  }
  async function fill(box, sport, look) {
    const slots = [...box.querySelectorAll('.lpslot')]; if (!slots.length || typeof liveProgress !== 'function') return 0;
    const gm = Object.fromEntries(slots.map((s) => [s.dataset.k, s.dataset.g]));
    const legs = [...new Set(slots.map((s) => s.dataset.k))].map(look).filter(Boolean);
    if (!legs.length) return 0;
    let pr; try { pr = await liveProgress(sport, legs); } catch (e) { return 120000; }
    let on = false, soon = false;
    for (const L of legs) { const o = pr[L[0]]; PROG[L[0]] = progHtml(L, o, gm[L[0]]); if (o && o.state === 'in') on = true; if (o && o.state === 'pre') soon = true; }
    box.querySelectorAll('.lpslot').forEach((s) => { s.innerHTML = PROG[s.dataset.k] || ''; });
    const n = box.querySelector('.sglivewrap .lpnote');
    if (n) n.textContent = `Live from ESPN · ${new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}${on ? ' · updates every minute' : ''}. Every option is shown; the Model record grades them all.`;
    return on ? 60000 : soon ? 180000 : 0;
  }
  function poll(box, sport, look) {   // one timer per page: a redraw starts it again; it stops once the live cards are gone
    clearTimeout(POLL);
    const run = async () => {
      if (!box.querySelector('.lpslot')) return;
      const ms = await fill(box, sport, look);
      if (ms) POLL = setTimeout(() => { if (document.hidden) document.addEventListener('visibilitychange', run, { once: true }); else run(); }, ms);
    };
    run();
  }
  // for a page that draws its own window cards (NFL): the Live now block, with its bars, put at the top of box
  function activeInto(box, cfg) {
    const a = active(cfg); if (!a) return null;
    box.prepend(a); poll(box, cfg.sport, cfg.active.look); return a;
  }

  // Model record section: every slip the Parlays tab showed, graded (daywin.report)
  // W: slips logged since the tab went live, W.rebuilt: the history rebuilt from boards saved before launch (shown apart)
  // period/label: the Model record menu's day, week or month (key d:2026-12-25 / w:<week> / m:2026-12, and its name), or null.
  // With one picked, only that period's slips show and every total is counted from them (Thomas, 2026-12-27).
  function record(W, period, label, sport) {
    if (sport) W = live(W, sport);
    const all = W;
    if (period) W = forPeriod(W, period);
    if (!('rebuilt' in W)) return part(W, true, label);
    const sec = el('section', 'sgrec');
    const day = new Date(W.golive).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'America/New_York' });
    const head = el('div', 'sghead'); head.append(el('h3', null, 'Parlays tab'), el('span', 'when', label ? `${label} · every slip it suggested, graded` : `every slip it suggested since going live ${day}, graded`)); sec.append(head);
    if (W.groups.length || W.slips.length) sec.append(part(W, false));
    else sec.append(el('p', 'sgempty', label ? emptyNote(all, W, label, day) : `Nothing graded since the tab went live on ${day} yet. Slips grade after their games finish.`));
    if (W.rebuilt && (!label || W.rebuilt.slips.length)) {
      const d = el('details', 'sgpast'); d.append(el('summary', null, 'Before launch: rebuilt history'));
      if (label && !W.slips.length) d.open = true;   // a week from before launch: show its rebuilt slips right away (Thomas, 2026-12-27)
      d.append(el('p', 'sgnote', 'What the Parlays tab would have shown, rebuilt from the live boards saved before each game (nothing after kickoff was used). Kept apart from the live record above.'));
      d.append(part(W.rebuilt, false)); sec.append(d);
    }
    return sec;
  }
  function part(W, own, label) {
    const sec = el(own ? 'section' : 'div', 'sgrec'), u = (x) => `${x > 0 ? '+' : ''}${x.toFixed(2)}u`;
    if (own) { const head = el('div', 'sghead'); head.append(el('h3', null, 'Parlays tab'), el('span', 'when', `${label ? label + ' · ' : ''}every slip it suggested, graded`)); sec.append(head); }
    if (own && label && !W.slips.length) { sec.append(el('p', 'sgempty', `No Parlays tab slips for ${label}.`)); return sec; }
    const tiles = (src, name) => { const t = el('div', 'sgsum'); for (const [k, x] of Object.entries(src || {})) { if (k === '0') continue; const d = el('div'); d.append(el('span', null, name(k)), el('b', null, `${x.won}-${x.bets - x.won}`), el('span', null, `${u(x.units)} · said ${pct(x.said)}`)); t.append(d); } return t; };
    sec.append(tiles(W.total, (k) => `${k}-leg slips`));
    const wt = waiting(W); if (wt) sec.append(wt);
    if (Object.keys(W.byopt || {}).length > 1) sec.append(tiles(W.byopt, (k) => `Option ${k}`));
    const tb = el('table', 'sgtab'), hr = el('tr');
    for (const h of ['Slip', 'Legs', 'Record', 'Hit', 'Said', 'Units']) hr.append(el('th', null, h));
    tb.append(hr);
    for (const g of W.groups) {
      const tr = el('tr'); for (const v of [g.name, String(g.n), `${g.won}-${g.lost}`, pct(g.hit), pct(g.said), u(g.units)]) tr.append(el('td', null, v));
      tr.lastChild.className = g.units >= 0 ? 'pos' : 'neg'; tb.append(tr);
    }
    const tw = el('div', 'sgtabw'); tw.style.overflowX = 'auto'; tw.append(tb); sec.append(tw);
    sec.append(past(W, { when: (x) => x.day, cap: 80 }));
    sec.append(el('p', 'sgnote', W.note || 'Each slip is graded as the Parlays tab showed it right before its window\'s first tip (best combo: before its first game). Every option counts, 1 unit a slip at the legs\' prices multiplied; a same-game parlay pays differently in the app. "Whole slate" overlaps the other windows, so the totals leave it out.'));
    return sec;
  }

  // Slips still waiting on their games (Thomas, 2026-12-27: "it does not show saturdays only fridays"): the tiles and table count
  // graded slips only, so name the waiting ones by window; their cards are in Past slips.
  function waiting(W) {
    const by = {};
    for (const x of W.slips || []) if (x.result === 'open') { const nm = (W.names || {})[x.key] || x.key; by[nm] = (by[nm] || 0) + 1; }
    const ks = Object.keys(by); if (!ks.length) return null;
    const p = el('p', 'sgnote gp-wait'); p.style.cssText = 'margin:0;padding:8px 10px;border:1px dashed var(--line);border-radius:8px;font-size:13px;';
    const b = el('b', null, 'Waiting on results: '); b.style.color = 'var(--ink)';
    p.append(b, ks.map((k) => `${k} ${by[k]}`).join(' · ') + '. Not counted above until graded; see Past slips.');
    return p;
  }

  // What an empty period says (Thomas, 2026-12-27: "why does nhl parlays tab for week 13 show nothing"): weeks before the tab went
  // live have only rebuilt slips (opened below), and weeks before the rebuilt history starts have none at all.
  function emptyNote(all, W, label, day) {
    if (W.rebuilt && W.rebuilt.slips.length) return `The Parlays tab went live ${day}, so ${label} has no live slips. Below is what it would have shown then, rebuilt from the boards saved before each game.`;
    const rs = ((all.rebuilt || {}).slips || []), first = rs.length ? rs[rs.length - 1] : null;
    const since = first ? (first.day ? dayName(first.day) : `week ${first.week}`) : null;
    return `No Parlays tab slips for ${label}. The tab went live ${day}${since ? `, and the rebuilt history before that starts ${since}` : ''}.`;
  }

  // Day / week / month filter for the record (Thomas, 2026-12-27): a slip's period keys come from the report (x.k, NFL: the day of its last
  // game, the NFL week, the month), else from its day (Monday-to-Sunday weeks, as the NBA/NHL/Multi menus use).
  const monday = (d) => { const x = new Date(d + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() - ((x.getUTCDay() + 6) % 7)); return x.toISOString().slice(0, 10); };
  const keysOf = (x) => x.k || (x.day ? ['d:' + x.day, 'w:' + monday(x.day), 'm:' + x.day.slice(0, 7)] : []);
  function forPeriod(W, period) {
    if (!W || !period) return W;
    const out = recount(W, (W.slips || []).filter((x) => keysOf(x).includes(period)));
    if (W.rebuilt) out.rebuilt = forPeriod(W.rebuilt, period);
    return out;
  }
  // totals, per-option and per-window rows counted from the given slips, as the server's report counts them
  function recount(W, slips) {
    const ov = (W.names || {}).sun ? 'sun' : 'all';   // the overlapping "whole slate" card stays out of the totals, as on the server
    const done = slips.filter((x) => x.result === 'won' || x.result === 'lost');
    const agg = (xs) => ({ bets: xs.length, won: xs.filter((x) => x.result === 'won').length, units: xs.reduce((a, x) => a + (x.units || 0), 0), said: xs.reduce((a, x) => a + (x.p || 0), 0) / xs.length });
    const total = {}, byopt = {}, order = (W.groups || []).map((g) => g.key + '|' + g.n), gk = {};
    for (const x of done) if (x.key !== ov) { (total[x.n] = total[x.n] || []).push(x); (byopt[x.opt || 1] = byopt[x.opt || 1] || []).push(x); }
    for (const x of done) (gk[x.key + '|' + x.n] = gk[x.key + '|' + x.n] || []).push(x);
    const keys = Object.keys(gk).sort((a, b) => ((order.indexOf(a) + 1) || 999) - ((order.indexOf(b) + 1) || 999));
    const out = Object.assign({}, W, {
      slips,
      total: Object.fromEntries(Object.entries(total).map(([n, xs]) => [n, agg(xs)])),
      byopt: Object.fromEntries(Object.entries(byopt).map(([i, xs]) => [i, agg(xs)])),
      groups: keys.map((k) => { const xs = gk[k], a = agg(xs), [key, n] = k.split('|'); return { key, name: (W.names || {})[key] || key, n: +n, bets: a.bets, won: a.won, lost: a.bets - a.won, hit: a.won / a.bets, said: a.said, units: a.units }; }),
    });
    return out;
  }

  // Refresh results (Thomas, 2026-12-27: "does the refresh button work correctly"): the Model record's Refresh results grades the
  // waiting legs from ESPN in the browser and keeps them in localStorage gg-live-<sport> (head.html liveCheck). Each slip leg
  // carries k, its key there (daywin.report / winrec.report), so the slips still waiting take those results, their WON/LOST and
  // units follow, and the totals are counted again. The next grading run makes them official.
  function live(W, sport) {
    if (!W || !W.slips) return W;
    let st = null; try { st = JSON.parse(localStorage.getItem('gg-live-' + sport) || 'null'); } catch (e) { st = null; }
    const res = (st && st.res) || {};
    let changed = 0;
    const slips = W.slips.map((x) => {
      if (x.result !== 'open' || !x.legs.some((L) => !L.r && L.k && res[L.k])) return x;
      const legs = x.legs.map((L) => (!L.r && L.k && res[L.k] ? Object.assign({}, L, { r: res[L.k], live: 1 }) : L));
      const rs = legs.map((L) => L.r || null);
      let result = 'open', units = 0;
      if (rs.includes('loss')) { result = 'lost'; units = -1; }
      else if (!rs.includes(null)) {
        const won = legs.filter((L) => L.r === 'win');
        if (won.length) { result = 'won'; units = Math.round((won.reduce((a, L) => a * dec(L.price), 1) - 1) * 1000) / 1000; } else result = 'push';
      }
      changed += 1;
      return Object.assign({}, x, { legs, result, units, live: result !== 'open' ? 1 : 0 });
    });
    const out = changed ? recount(W, slips) : Object.assign({}, W);
    if (W.rebuilt) out.rebuilt = live(W.rebuilt, sport);
    return out;
  }

  // Past slips list (Thomas, 2026-12-27: "easier to see what hit/missed, a little congested"): grouped by day (NFL: week), each slip a
  // card with a WON/LOST badge, legs hit count and units on top, then one row per leg with a green ✓ / red ✗ circle, the game and
  // chance on a small second line and the price on the right. Chips filter All / Won / Lost / Waiting.
  // W: daywin/winrec report (slips newest first, names), o.when(x) -> day key or label, o.label(key) -> heading, o.cap
  const RES = { won: ['Won', 'won'], lost: ['Lost', 'lost'], push: ['Push', 'push'], open: ['Waiting', 'open'] };
  const MK = { win: ['✓', 'win'], loss: ['✗', 'loss'], push: ['–', 'push'], void: ['–', 'push'] };
  const dayName = (d) => { const x = new Date(String(d).slice(0, 10) + 'T12:00:00'); return isNaN(x) ? String(d) : x.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' }); };
  function style() {
    if (document.getElementById('gg-past-css')) return;
    const st = el('style'); st.id = 'gg-past-css';
    st.textContent = `
.gp-past > summary { cursor: pointer; font: 700 16px var(--display, inherit); padding: 10px 0; }
.gp-chips { display: flex; flex-wrap: wrap; gap: 6px; margin: 4px 0 2px; }
.gp-chips button { font: 600 13px var(--body, inherit); padding: 6px 12px; border-radius: 999px; border: 1px solid var(--line); background: transparent; color: var(--ink); cursor: pointer; }
.gp-chips button[aria-pressed="true"] { background: var(--ink); color: var(--panel); border-color: var(--ink); }
.gp-day { display: flex; justify-content: space-between; gap: 8px; font: 700 13px var(--body, inherit); letter-spacing: .06em; text-transform: uppercase; color: var(--muted); margin: 18px 0 8px; padding-bottom: 4px; border-bottom: 1px solid var(--line); }
.gp-day span + span { text-transform: none; }
.gp-day .pos { color: var(--pos); } .gp-day .neg { color: var(--neg); }
.gp-slip { border: 1px solid var(--line); border-left: 5px solid var(--line); border-radius: 10px; padding: 10px 12px 6px; margin: 0 0 10px; background: var(--panel); }
.gp-slip.won { border-left-color: var(--pos); background: var(--turf-soft); }
.gp-slip.lost { border-left-color: var(--neg); }
.gp-top { display: flex; align-items: center; gap: 8px; }
.gp-bd { font: 800 11.5px var(--body, inherit); letter-spacing: .05em; text-transform: uppercase; padding: 3px 8px; border-radius: 6px; background: var(--bg); color: var(--muted); flex: 0 0 auto; }
.gp-bd.won { background: var(--pos); color: var(--panel); } .gp-bd.lost { background: var(--neg); color: var(--panel); }
.gp-name { font: 700 15px var(--body, inherit); flex: 1; min-width: 0; }
.gp-u { font: 700 16px var(--display, inherit); font-variant-numeric: tabular-nums; white-space: nowrap; }
.gp-u.pos { color: var(--pos); } .gp-u.neg { color: var(--neg); } .gp-u.dim { color: var(--muted); }
.gp-sub { font-size: 12.5px; color: var(--muted); margin: 3px 0 6px; }
.gp-sub b { color: var(--ink); }
.gp-leg { display: flex; align-items: center; gap: 10px; padding: 7px 0; border-top: 1px solid var(--line); }
.gp-mk { width: 22px; height: 22px; flex: 0 0 22px; border-radius: 50%; display: grid; place-items: center; font: 800 13px/1 var(--body, inherit); background: var(--bg); color: var(--muted); box-shadow: inset 0 0 0 1.5px var(--line); }
.gp-mk.win { background: var(--pos); color: var(--panel); box-shadow: none; }
.gp-mk.loss { background: var(--neg); color: var(--panel); box-shadow: none; }
.gp-lb { flex: 1; min-width: 0; font-size: 14.5px; line-height: 1.25; color: var(--ink); }
.gp-lb small { display: block; font-size: 12px; color: var(--muted); margin-top: 1px; }
.gp-leg.loss .gp-lb { color: var(--neg); font-weight: 600; }
.gp-leg.loss .gp-lb small { color: var(--muted); font-weight: 400; }
.gp-leg.push .gp-lb { text-decoration: line-through; color: var(--muted); }
.gp-pr { font-size: 13.5px; color: var(--muted); font-variant-numeric: tabular-nums; white-space: nowrap; }
.gp-more { display: block; width: 100%; font: 600 14px var(--body, inherit); color: var(--turf); background: none; border: 0; padding: 10px; cursor: pointer; }
.gp-empty { color: var(--muted); font-size: 14px; margin: 10px 0; }`;
    document.head.append(st);
  }
  function past(W, o) {
    style();
    o = o || {};
    const when = o.when || ((x) => x.day), label = o.label || dayName;
    const gd = (x) => ((x.k || []).find((k) => k.startsWith('d:')) || 'd:' + (x.day || '')).slice(2);   // newest game day first (NFL: Saturday before Friday within a week)
    const slips = (W.slips || []).map((x, i) => [x, i]).sort((a, b) => (gd(b[0]) > gd(a[0]) ? 1 : gd(b[0]) < gd(a[0]) ? -1 : a[1] - b[1])).map((z) => z[0]);
    const u = (x) => `${x > 0 ? '+' : ''}${x.toFixed(2)}u`;
    const det = el('details', 'sgpast gp-past'); det.append(el('summary', null, `Past slips (${slips.length})`));
    const body = el('div'); det.append(body);
    // All / Settled / Won / Lost / Waiting, always all five, remembered between visits (Thomas, 2026-12-27)
    const FILT = [['all', 'All'], ['settled', 'Settled'], ['won', 'Won'], ['lost', 'Lost'], ['open', 'Waiting']];
    const fits = (x, k) => k === 'all' || (k === 'settled' ? ['won', 'lost', 'push'].includes(x.result) : k === 'open' ? !['won', 'lost', 'push'].includes(x.result) : x.result === k);
    let filt = 'all', shown = o.cap || 40;
    try { const f = localStorage.getItem('gg-past-filt'); if (FILT.some(([k]) => k === f)) filt = f; } catch (e) {}
    const draw = () => {
      body.replaceChildren();
      const chips = el('div', 'gp-chips'); chips.setAttribute('role', 'group'); chips.setAttribute('aria-label', 'Show');
      for (const [k, t] of FILT) {
        const n = slips.filter((x) => fits(x, k)).length;
        const b = el('button', null, `${t} ${n}`); b.type = 'button'; b.setAttribute('aria-pressed', filt === k);
        b.onclick = () => { filt = k; shown = o.cap || 40; try { localStorage.setItem('gg-past-filt', k); } catch (e) {} draw(); }; chips.append(b);
      }
      body.append(chips);
      const xs = slips.filter((x) => fits(x, filt));
      if (!xs.length) { body.append(el('p', 'gp-empty', `No ${filt === 'all' ? '' : FILT.find(([k]) => k === filt)[1].toLowerCase() + ' '}slips here.`)); return; }
      let last = null;
      for (const x of xs.slice(0, shown)) {
        const k = when(x);
        if (k !== last) {   // day header with that day's record
          last = k;
          const g = xs.filter((y) => when(y) === k && (y.result === 'won' || y.result === 'lost'));
          const w = g.filter((y) => y.result === 'won').length, un = g.reduce((a, y) => a + (y.units || 0), 0);
          const h = el('div', 'gp-day'); h.append(el('span', null, label(k)));
          const r = el('span', g.length ? (un >= 0 ? 'pos' : 'neg') : null, g.length ? `${w}-${g.length - w} · ${u(un)}` : 'waiting');
          h.append(r); body.append(h);
        }
        body.append(slipCard(W, x, u));
      }
      if (xs.length > shown) {
        const b = el('button', 'gp-more', `Show ${Math.min(40, xs.length - shown)} more`); b.type = 'button';
        b.onclick = () => { shown += 40; draw(); }; body.append(b);
      }
    };
    draw();
    return det;
  }
  function slipCard(W, x, u) {
    const r = RES[x.result] || RES.open, c = el('div', 'gp-slip ' + r[1]);
    const top = el('div', 'gp-top');
    top.append(el('span', 'gp-bd ' + r[1], r[0]), el('span', 'gp-name', `${x.n || x.legs.length}-leg · ${(W.names || {})[x.key] || x.key || 'Slip'}`));
    top.append(el('span', 'gp-u ' + (x.result === 'won' ? 'pos' : x.result === 'lost' ? 'neg' : 'dim'), x.result === 'won' || x.result === 'lost' ? u(x.units || 0) : '—'));
    c.append(top);
    const done = x.legs.filter((L) => L.r === 'win' || L.r === 'loss'), hit = done.filter((L) => L.r === 'win').length, miss = done.length - hit;
    const sub = el('div', 'gp-sub');
    const bits = [];
    if (x.opt > 1) bits.push(`Option ${x.opt}`);
    if (done.length) bits.push(miss ? `${hit} of ${x.legs.length} hit · missed ${miss}` : `${hit} of ${x.legs.length} hit`);
    if (x.price) bits.push(`paid ${am(x.price)}`);
    if (x.p != null) bits.push(`said ${pct(x.p)}`);
    sub.textContent = bits.join(' · ');
    c.append(sub);
    for (const L of x.legs) {
      const m = MK[L.r] || ['', 'wait'], row = el('div', 'gp-leg ' + m[1]);
      row.append(el('span', 'gp-mk ' + m[1], m[0]));
      const lb = el('span', 'gp-lb', L.label); lb.append(el('small', null, [L.game, L.p != null ? pct(L.p) : null].filter(Boolean).join(' · '))); row.append(lb);
      row.append(el('span', 'gp-pr', L.price != null ? fo(L.price) : ''));
      c.append(row);
    }
    return c;
  }

  window.GGW = { parlays, record, past, emptyNote, waiting, forPeriod, live, activeInto };
})();
