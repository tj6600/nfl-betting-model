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
    const c = opts(S.combo);
    if (c) wrap.append(card(cfg, 'Best combo across windows', (S.combo.wins || []).map((k) => (WIN.find((w) => w[0] === k) || [k, k])[1]).join(' + '), c, 'combo', true));
    for (const [k, name] of WIN) {
      const gs = cfg.games.filter((g) => g.start && inWin(k, g.start)).map((g) => g.game);
      if (!gs.length) continue;
      const o = opts(S[k]);
      grid.append(card(cfg, name, when(gs), o || (gs.every(started) ? 'All games in this window have started.' : 'No legs fit yet. Props may not be posted for these games.'), k));
    }
    if (!grid.children.length && !c) grid.append(el('p', 'sgempty', 'No games left tonight.'));
    wrap.append(grid);
    wrap.append(el('p', 'sgnote', 'Built from the likeliest bets on the board that are still fairly priced, by tip-off time (Eastern). Options never share a leg, a player or a game winner. Every option is logged before its window\'s first tip and graded in the Model record.'));
    box.append(wrap);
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
      li.append(lg, el('span', 'ch', pct(L.p)), el('span', 'pr', fo(L.price))); ul.append(li);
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
    if (acts.children.length) c.append(acts);
    return c;
  }

  // Model record section: every slip the Parlays tab showed, graded (daywin.report)
  // W: slips logged since the tab went live, W.rebuilt: the history rebuilt from boards saved before launch (shown apart)
  function record(W) {
    if (!('rebuilt' in W)) return part(W, true);
    const sec = el('section', 'sgrec');
    const day = new Date(W.golive).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'America/New_York' });
    const head = el('div', 'sghead'); head.append(el('h3', null, 'Parlays tab'), el('span', 'when', `every slip it suggested since going live ${day}, graded`)); sec.append(head);
    if (W.groups.length || W.slips.length) sec.append(part(W, false));
    else sec.append(el('p', 'sgempty', `Nothing graded since the tab went live on ${day} yet. Slips grade after their games finish.`));
    if (W.rebuilt) {
      const d = el('details', 'sgpast'); d.append(el('summary', null, 'Before launch: rebuilt history'));
      d.append(el('p', 'sgnote', 'What the Parlays tab would have shown, rebuilt from the live boards saved before each game (nothing after kickoff was used). Kept apart from the live record above.'));
      d.append(part(W.rebuilt, false)); sec.append(d);
    }
    return sec;
  }
  function part(W, own) {
    const sec = el(own ? 'section' : 'div', 'sgrec'), u = (x) => `${x > 0 ? '+' : ''}${x.toFixed(2)}u`;
    if (own) { const head = el('div', 'sghead'); head.append(el('h3', null, 'Parlays tab'), el('span', 'when', 'every slip it suggested, graded')); sec.append(head); }
    const tiles = (src, name) => { const t = el('div', 'sgsum'); for (const [k, x] of Object.entries(src || {})) { if (k === '0') continue; const d = el('div'); d.append(el('span', null, name(k)), el('b', null, `${x.won}-${x.bets - x.won}`), el('span', null, `${u(x.units)} · said ${pct(x.said)}`)); t.append(d); } return t; };
    sec.append(tiles(W.total, (k) => `${k}-leg slips`));
    if (Object.keys(W.byopt || {}).length > 1) sec.append(tiles(W.byopt, (k) => `Option ${k}`));
    const tb = el('table', 'sgtab'), hr = el('tr');
    for (const h of ['Slip', 'Legs', 'Record', 'Hit', 'Said', 'Units']) hr.append(el('th', null, h));
    tb.append(hr);
    for (const g of W.groups) {
      const tr = el('tr'); for (const v of [g.name, String(g.n), `${g.won}-${g.lost}`, pct(g.hit), pct(g.said), u(g.units)]) tr.append(el('td', null, v));
      tr.lastChild.className = g.units >= 0 ? 'pos' : 'neg'; tb.append(tr);
    }
    const tw = el('div', 'sgtabw'); tw.style.overflowX = 'auto'; tw.append(tb); sec.append(tw);
    const det = el('details', 'sgpast'); det.append(el('summary', null, `Past slips (${W.slips.length})`));
    for (const x of W.slips.slice(0, 80)) {
      const r = el('div', 'sgslip ' + x.result);
      r.append(el('b', null, `${x.day} · ${W.names[x.key] || x.key} · ${x.n} legs${x.opt > 1 ? ` · option ${x.opt}` : ''} · ${x.result === 'won' ? 'WON ' + u(x.units) : x.result === 'lost' ? 'lost' : x.result === 'push' ? 'push' : 'not graded yet'}`));
      for (const L of x.legs) r.append(el('div', null, `${L.r === 'win' ? '✓' : L.r === 'loss' ? '✗' : L.r ? '–' : '·'} ${L.label} (${L.game}) ${fo(L.price)} · ${pct(L.p)}`));
      det.append(r);
    }
    sec.append(det);
    sec.append(el('p', 'sgnote', W.note || 'Each slip is graded as the Parlays tab showed it right before its window\'s first tip (best combo: before its first game). Every option counts, 1 unit a slip at the legs\' prices multiplied; a same-game parlay pays differently in the app. "Whole slate" overlaps the other windows, so the totals leave it out.'));
    return sec;
  }

  window.GGW = { parlays, record };
})();
