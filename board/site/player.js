// Player card (Thomas, 2026-12-04: "I like bar graphs more", plus spray charts of QB throws, RB runs, WR targets, NBA and
// NHL shots). One card for the NFL, NBA and NHL pages, opened from any player name:
//   * team-color header, then a bar for each game with tonight's line drawn across (green = that game would have hit the
//     chosen side). The stat, line and Over/Under can be changed; tonight's board lines for the stat are one tap away.
//   * Last 5 / Last 10 / all games hit counts and the median, next to the board's own chance and break-even for that line.
//     The board chance is what the page uses: the player's own hit rate tested worse (2026-11-29), so it is shown for
//     judgment only.
//   * Game log and Spray chart tabs. Spray data is board/site/spray/<sport>/<TEAM>.json (scripts/spray.py, free sources),
//     loaded only when the tab opens.
//   GGP.open(cfg)                 the card (cfg documented at open() below)
//   GGP.strip(values, line, side) the small last-8-games bar strip and hit chips used on board rows
(function () {
  const NS = 'http://www.w3.org/2000/svg';
  const mk = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const sv = (tag, at) => { const e = document.createElementNS(NS, tag); for (const k in at || {}) e.setAttribute(k, at[k]); return e; };
  const st = (tag, at, text) => { const e = sv(tag, at); e.textContent = text; return e; };
  const fmtOdds = (o) => (o == null ? '—' : (o > 0 ? '+' : '') + o);
  const imp = (a) => (a < 0 ? -a / (-a + 100) : 100 / (a + 100));
  const pc = (p) => Math.round(p * 100) + '%';
  const hitOf = (v, line, side) => (side === 'Under' ? v < line : v > line);
  const median = (xs) => { const s = xs.slice().sort((a, b) => a - b); const n = s.length; return n ? (n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2) : null; };
  const color = (sport, team) => (window.GGT && GGT.color ? GGT.color(sport, team) : ['#1f6b3a', '#ffffff']);

  // ---------- styles ----------
  const css = `
.gp-ov { position: fixed; inset: 0; background: rgba(10,16,12,.55); display: flex; align-items: flex-start; justify-content: center; padding: 18px 10px; overflow-y: auto; z-index: 60; }
.gp { background: var(--panel); color: var(--ink); border: 1px solid var(--line); border-radius: 14px; width: 100%; max-width: 560px; overflow: hidden; }
.gp-band { position: relative; display: flex; align-items: center; gap: 12px; padding: 14px 16px; color: var(--t1);
  background: linear-gradient(100deg, var(--c1) 0 74%, var(--c2) 74% 100%); }
.gp-band .gp-tm { width: 44px; height: 44px; flex: none; border-radius: 50%; background: rgba(255,255,255,.18); display: grid; place-items: center; font: 700 17px var(--display); }
.gp-band > div:nth-child(2) { flex: 1; min-width: 0; }
.gp-x:focus { outline: none; } .gp-x:focus-visible { outline: 2px solid #fff; outline-offset: 2px; }
.gp-band h2 { margin: 0; font: 700 26px/1.05 var(--display); }
.gp-band small { display: block; opacity: .92; font-size: 13px; margin-top: 2px; }
.gp-band .gp-x { margin-left: auto; align-self: flex-start; background: rgba(0,0,0,.18); color: inherit; border: 0; width: 34px; height: 34px; border-radius: 50%; font-size: 20px; cursor: pointer; flex: none; }
.gp-extra { padding: 10px 14px 0; display: flex; flex-direction: column; gap: 8px; }
.gp-extra > * { margin: 0 !important; }
.gp-seg { display: flex; gap: 6px; padding: 12px 14px 2px; overflow-x: auto; scrollbar-width: none; }
.gp-seg button, .gp-lines button { font: 600 13px var(--display); text-transform: uppercase; letter-spacing: .4px; padding: 6px 12px; border-radius: 999px;
  border: 1px solid var(--line); background: transparent; color: var(--muted); white-space: nowrap; cursor: pointer; }
.gp-seg button.on { background: var(--ink); color: var(--panel); border-color: var(--ink); }
.gp-ctl { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 10px 14px 4px; }
.gp-step, .gp-side { display: flex; border: 1px solid var(--line); border-radius: 10px; overflow: hidden; }
.gp-step button, .gp-side button { border: 0; background: var(--bg); color: var(--muted); font: 600 17px var(--display); padding: 6px 13px; cursor: pointer; }
.gp-step output { min-width: 62px; text-align: center; padding: 6px 4px; font: 700 18px var(--display); }
.gp-side button { background: transparent; font-size: 14px; text-transform: uppercase; padding: 8px 13px; }
.gp-side button.on { background: var(--turf); color: #fff; }
.gp-lines { display: flex; gap: 6px; padding: 6px 14px 0; overflow-x: auto; scrollbar-width: none; align-items: center; }
.gp-lines span { font-size: 12px; color: var(--muted); white-space: nowrap; }
.gp-lines button { text-transform: none; font: 500 12px var(--body); padding: 4px 9px; letter-spacing: 0; }
.gp-lines button.on { border-color: var(--turf); color: var(--turf); font-weight: 600; }
.gp-chart { padding: 6px 10px 0; }
.gp-chart svg { display: block; width: 100%; height: auto; }
.gp-kpi { display: grid; grid-template-columns: repeat(4, 1fr); border-top: 1px solid var(--line); border-bottom: 1px solid var(--line); margin-top: 6px; }
.gp-kpi div { padding: 9px 4px; text-align: center; border-right: 1px solid var(--line); }
.gp-kpi div:last-child { border-right: 0; }
.gp-kpi b { display: block; font: 700 22px/1.05 var(--display); }
.gp-kpi small { color: var(--muted); font-size: 12px; }
.gp-board { display: flex; justify-content: space-between; align-items: center; gap: 10px; padding: 11px 16px; background: var(--turf-soft); font-size: 14px; }
.gp-board small { display: block; color: var(--muted); font-size: 12px; }
.gp-board b { font: 700 24px var(--display); color: var(--turf); }
.gp-board.none { background: var(--bg); color: var(--muted); }
.gp-tabs { display: flex; border-bottom: 1px solid var(--line); }
.gp-tabs button { flex: 1; background: transparent; border: 0; padding: 11px 0; font: 600 15px var(--display); text-transform: uppercase; color: var(--muted); cursor: pointer; letter-spacing: .4px; }
.gp-tabs button.on { color: var(--ink); box-shadow: inset 0 -3px var(--turf); }
.gp-body { padding: 4px 8px 8px; }
.gp-body table { width: 100%; border-collapse: collapse; font-size: 14px; font-variant-numeric: tabular-nums; }
.gp-body th { font: 600 12px var(--display); text-transform: uppercase; color: var(--muted); padding: 8px 6px; border-bottom: 1px solid var(--line); text-align: right; white-space: nowrap; }
.gp-body td { padding: 7px 6px; border-bottom: 1px solid var(--line); text-align: right; white-space: nowrap; }
.gp-body th.l, .gp-body td.l { text-align: left; }
.gp-body td.hit { color: var(--pos); font-weight: 600; } .gp-body td.miss { color: var(--neg); font-weight: 600; }
.gp-body td.dnp { color: var(--muted); text-align: left; }
.gp-body .gp-tw { overflow-x: auto; }
.gp-foot { padding: 8px 16px 14px; color: var(--muted); font-size: 12px; margin: 0; }
.gp-sp { padding: 6px 6px 0; }
.gp-sp svg { display: block; width: 100%; height: auto; max-width: 460px; margin: 0 auto; }
.gp-sp .gp-seg { padding: 4px 6px 8px; }
.gp-leg { display: flex; flex-wrap: wrap; gap: 4px 14px; justify-content: center; font-size: 12px; color: var(--muted); padding: 6px 4px; }
.gp-leg button { background: transparent; border: 1px solid var(--line); border-radius: 999px; padding: 4px 10px; font: inherit; color: var(--ink); cursor: pointer; }
.gp-leg button.off { opacity: .45; text-decoration: line-through; }
.gp-legtip { width: 100%; text-align: center; font-size: 11px; }
.gp-sp.hide-made .k-made, .gp-sp.hide-miss .k-miss, .gp-sp.hide-gold .k-gold, .gp-sp.hide-bad .k-bad { display: none; }
.gp-leg .gp-key { display: inline-block; width: 14px; height: 14px; max-width: none; margin: 0 5px 0 0; vertical-align: -2px; }
.gp-leg i { display: inline-block; width: 10px; height: 10px; border-radius: 50%; margin-right: 5px; vertical-align: -1px; }
.gp-zones { display: grid; grid-template-columns: repeat(var(--n, 3), 1fr); gap: 6px; padding: 4px 6px 8px; }
.gp-zones div { background: var(--bg); border-radius: 10px; padding: 8px; text-align: center; }
.gp-zones b { display: block; font: 700 19px/1.1 var(--display); } .gp-zones small { color: var(--muted); font-size: 12px; }
.gp-old { margin: 8px 6px 4px; padding: 10px 12px; border-radius: 10px; background: var(--gold-soft); border-left: 4px solid var(--gold); font-size: 13px; line-height: 1.35; }
.gp-old b { font-weight: 600; }
.gp-vsh { padding: 14px 8px 6px; border-top: 1px solid var(--line); margin-top: 10px; }
.gp-vsh b { display: block; font: 600 16px var(--display); text-transform: uppercase; letter-spacing: .3px; }
.gp-vsh small { display: block; color: var(--muted); font-size: 12px; margin-top: 2px; }
.gp-sub { margin: 8px 8px 2px; font-size: 13px; color: var(--muted); }
.gp-bars { padding: 4px 8px; display: grid; gap: 6px; }
.gp-bar { display: grid; grid-template-columns: 62px 1fr 40px; align-items: center; gap: 8px; font-size: 13px; }
.gp-bar .tr { position: relative; height: 12px; background: var(--bg); border-radius: 6px; }
.gp-bar .tr i { position: absolute; left: 0; top: 0; bottom: 0; background: var(--turf); border-radius: 6px; }
.gp-bar .tr em { position: absolute; top: -3px; bottom: -3px; width: 2px; background: var(--ink); opacity: .7; }
.gp-bar .v { text-align: right; font-variant-numeric: tabular-nums; }
.gp-body table.gp-vt td, .gp-body table.gp-vt th { padding: 6px 6px; }
.gp-body table.gp-vt tr.hot td { background: var(--turf-soft); font-weight: 600; }
.gp-empty { padding: 24px 12px; text-align: center; color: var(--muted); font-size: 14px; }
.gp-strip { display: flex; align-items: center; gap: 8px; margin-top: 6px; flex-wrap: wrap; }
.gp-strip svg { flex: none; }
.gp-strip span { font-size: 12px; color: var(--muted); white-space: nowrap; }
.gp-strip b { font-weight: 600; } .gp-strip .pos { color: var(--pos); } .gp-strip .neg { color: var(--neg); }
@media (max-width: 520px) { .gp-ov { padding: 0; } .gp { border-radius: 0; min-height: 100%; border: 0; } .gp-band > div:nth-child(2) { flex: 1; min-width: 0; }
.gp-x:focus { outline: none; } .gp-x:focus-visible { outline: 2px solid #fff; outline-offset: 2px; }
.gp-band h2 { font-size: 23px; } }
`;
  const style = mk('style'); style.textContent = css; document.head.append(style);

  // ---------- bar chart ----------
  // games: [{lbl, v}] oldest first, v null = did not play
  function bars(games, line, side, opt) {
    opt = opt || {};
    const W = opt.w || 340, H = opt.h || 170, n = Math.max(games.length, 1), lab = opt.labels !== false;
    const top = lab ? 16 : 3, bot = lab ? 18 : 2, vals = games.map((g) => g.v).filter((v) => v != null);
    const max = Math.max(1, line || 0, ...vals) * (lab ? 1.12 : 1.05);
    const y = (v) => H - bot - (v / max) * (H - bot - top);
    const RM = lab && line != null ? 30 : 0, bw = (W - RM) / n, svg = sv('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': opt.aria || 'Bar chart of recent games' });
    if (opt.split != null && opt.split > 0 && opt.split < n) {   // games with his current team are shaded (NFL team changes)
      const x0 = opt.split * bw;
      svg.append(sv('rect', { x: x0, y: 0, width: W - x0, height: H - bot, style: 'fill:var(--turf-soft);opacity:.6' }));
      if (lab) svg.append(st('text', { x: x0 + 4, y: 11, 'font-size': 10, style: 'fill:var(--muted)' }, opt.splitLbl || ''));
    }
    games.forEach((g, i) => {
      const x = i * bw + bw * 0.17, w = bw * 0.66, cx = x + w / 2;
      if (g.v == null) {
        if (lab) svg.append(st('text', { x: cx, y: H - bot - 4, 'font-size': 9, 'text-anchor': 'middle', style: 'fill:var(--muted)' }, 'DNP'));
      } else {
        const ok = line == null ? true : hitOf(g.v, line, side);
        const hgt = Math.max(2, H - bot - y(g.v));
        svg.append(sv('rect', { x, y: H - bot - hgt, width: w, height: hgt, rx: Math.min(3, w / 3), style: `fill:var(${line == null ? '--turf' : ok ? '--pos' : '--neg'});opacity:${ok ? 1 : 0.72}` }));
        if (lab && n <= 20) svg.append(st('text', { x: cx, y: H - bot - hgt - 4, 'font-size': n > 14 ? 9 : 11, 'text-anchor': 'middle', style: 'fill:var(--ink)' }, String(g.v)));
      }
      if (lab) svg.append(st('text', { x: cx, y: H - 4, 'font-size': n > 14 ? 8 : 10, 'text-anchor': 'middle', style: `fill:var(${opt.sel === i ? '--ink' : '--muted'});font-weight:${opt.sel === i ? 700 : 400}` }, g.lbl));
      if (opt.sel === i) svg.append(sv('rect', { x: i * bw + 1, y: 1, width: bw - 2, height: H - 2, rx: 5, 'stroke-width': 1.5, style: 'fill:none;stroke:var(--ink);opacity:.55' }));
      if (opt.onPick && g.v != null && g.key != null) {   // tap a game's bar: its spray chart (Thomas, 2026-12-04)
        const hit = sv('rect', { x: i * bw, y: 0, width: bw, height: H, style: 'fill:transparent;cursor:pointer' });
        hit.setAttribute('role', 'button'); hit.setAttribute('tabindex', '0'); hit.setAttribute('aria-label', `${g.lbl}: ${g.v}. Show this game's chart`);
        hit.addEventListener('click', () => opt.onPick(i));
        hit.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); opt.onPick(i); } });
        svg.append(hit);
      }
    });
    if (line != null) {
      svg.append(sv('line', { x1: 0, x2: W, y1: y(line), y2: y(line), 'stroke-dasharray': '4 3', 'stroke-width': lab ? 1.5 : 1.2, style: 'stroke:var(--ink)' }));
      if (lab) svg.append(st('text', { x: W - 1, y: y(line) + 4, 'font-size': 11, 'font-weight': 600, 'text-anchor': 'end', style: 'fill:var(--ink);paint-order:stroke;stroke:var(--panel);stroke-width:3px' }, String(line)));
    }
    return svg;
  }

  // board-row strip: last 8 games + L5 and all-games hit counts
  function strip(values, line, side, opt) {
    opt = opt || {};
    const played = values.filter((v) => v != null);
    if (!played.length || line == null) return null;
    const wrap = mk('div', 'gp-strip');
    const sg = bars(values.slice(-8).map((v) => ({ v })), line, side, { labels: false, w: 120, h: 30, aria: `Last ${Math.min(8, values.length)} games against ${line}` });
    sg.setAttribute('width', 120); sg.setAttribute('height', 30); sg.style.width = '120px'; sg.style.height = '30px';
    wrap.append(sg);
    const cnt = (xs) => [xs.filter((v) => hitOf(v, line, side)).length, xs.length];
    const [h5, n5] = cnt(played.slice(-5)), [ha, na] = cnt(played);
    const a = mk('span'); a.append('L5 '); a.append(mk('b', h5 / n5 >= 0.6 ? 'pos' : h5 / n5 <= 0.4 ? 'neg' : '', `${h5}/${n5}`));
    wrap.append(a, mk('span', null, `${opt.allLbl || 'Season'} ${ha}/${na}`));
    return wrap;
  }

  // ---------- spray charts ----------
  const SPRAY = {};
  function sprayData(sport, team) {
    const k = sport + '/' + team;
    if (!SPRAY[k]) SPRAY[k] = fetch(`spray/${sport}/${encodeURIComponent(team)}.json`, { cache: 'no-cache' }).then((r) => (r.ok ? r.json() : {})).catch(() => ({}));
    return SPRAY[k];
  }
  let DEF = null;
  const defData = () => (DEF = DEF || fetch('spray/nfl_def.json', { cache: 'no-cache' }).then((r) => (r.ok ? r.json() : null)).catch(() => null));
  const jit = (seed) => { const x = Math.sin(seed * 12.9898) * 43758.5453; return x - Math.floor(x); };   // fixed scatter per point
  const dot = (x, y, kind, r) => { const e = dot0(x, y, kind, r); e.classList.add('k-' + kind); return e; };
  const dot0 = (x, y, kind, r) => {
    const R = r || 3.4;
    if (kind === 'made') return sv('circle', { cx: x, cy: y, r: R, style: 'fill:var(--pos);opacity:.85' });
    if (kind === 'miss') return sv('circle', { cx: x, cy: y, r: R - 0.6, 'stroke-width': 1.3, style: 'fill:none;stroke:var(--neg);opacity:.7' });
    if (kind === 'gold') return sv('circle', { cx: x, cy: y, r: R + 1, 'stroke-width': 1, style: 'fill:var(--gold);stroke:var(--panel)' });
    if (kind === 'bad') { const g = sv('g', { style: 'stroke:var(--neg)', 'stroke-width': 1.8 }); g.append(sv('line', { x1: x - R, y1: y - R, x2: x + R, y2: y + R }), sv('line', { x1: x - R, y1: y + R, x2: x + R, y2: y - R })); return g; }
    return sv('circle', { cx: x, cy: y, r: R - 0.6, 'stroke-width': 1.2, style: 'fill:none;stroke:var(--muted);opacity:.75' });
  };
  // legend = filter (Thomas, 2026-12-04): tap a dot type to hide or show it; the choice stays while the card is open
  let SP_BOX = null;
  const legend = (items) => {
    const l = mk('div', 'gp-leg'), box = SP_BOX;
    for (const [c, t, hollow, k] of items) {
      // the key is drawn with the chart's own mark (an X for blocked shots and interceptions, a ring for misses)
      const s = mk(k ? 'button' : 'span'), ic = sv('svg', { viewBox: '0 0 14 14', width: 14, height: 14, class: 'gp-key', 'aria-hidden': 'true' });
      if (k) ic.append(dot0(7, 7, k, 4.6)); else ic.append(sv('line', { x1: 1, x2: 13, y1: 7, y2: 7, 'stroke-width': 2.5, style: `stroke:${c}` }));
      void hollow; s.append(ic, t);
      if (k && box) {
        s.type = 'button'; const on = () => !box.classList.contains('hide-' + k);
        const sync = () => { s.setAttribute('aria-pressed', String(on())); s.classList.toggle('off', !on()); };
        s.onclick = () => { box.classList.toggle('hide-' + k); sync(); }; sync();
      }
      l.append(s);
    }
    if (box && items.some((x) => x[3])) l.append(mk('span', 'gp-legtip', 'Tap to hide or show'));
    return l;
  };
  const zones = (items) => { const z = mk('div', 'gp-zones'); z.style.setProperty('--n', items.length); for (const [b, s] of items) { const d = mk('div'); d.append(mk('b', null, b), mk('small', null, s)); z.append(d); } return z; };
  const pctOf = (a, b) => (b ? Math.round(100 * a / b) + '%' : '—');

  // NBA half court, feet: x 0-50 across, y 0-47 from the baseline; shot y is measured from the hoop line in this feed
  function nbaCourt(shots) {
    const S = 10, W = 50 * S, H = 47 * S, HY = 5.25;
    const svg = sv('svg', { viewBox: `-6 -6 ${W + 12} ${H + 12}`, role: 'img', 'aria-label': 'Shot chart' });
    const ln = { style: 'fill:none;stroke:var(--line)', 'stroke-width': 3 };
    svg.append(sv('rect', { x: 0, y: 0, width: W, height: H, rx: 6, style: 'fill:var(--bg);stroke:var(--line)', 'stroke-width': 3 }));
    svg.append(sv('rect', { x: 17 * S, y: 0, width: 16 * S, height: 19 * S, style: 'fill:var(--turf-soft);stroke:var(--line)', 'stroke-width': 3 }));
    svg.append(sv('circle', { cx: 25 * S, cy: 19 * S, r: 6 * S, ...ln }));
    // three-point line: corners 22 ft out, arc 23.75 ft from the hoop
    const cy = 14 * S, a = Math.sqrt(23.75 ** 2 - 22 ** 2);
    svg.append(sv('path', { d: `M ${3 * S} 0 L ${3 * S} ${(HY + a) * S} A ${23.75 * S} ${23.75 * S} 0 0 0 ${47 * S} ${(HY + a) * S} L ${47 * S} 0`, ...ln }));
    svg.append(sv('line', { x1: 22 * S, x2: 28 * S, y1: 4 * S, y2: 4 * S, style: 'stroke:var(--muted)', 'stroke-width': 3 }));
    svg.append(sv('circle', { cx: 25 * S, cy: HY * S, r: 0.75 * S, 'stroke-width': 3, style: 'fill:none;stroke:var(--gold)' }));
    svg.append(sv('path', { d: `M ${21 * S} ${H} A ${4 * S} ${4 * S} 0 0 1 ${29 * S} ${H}`, ...ln }));
    void cy;
    // misses first so makes sit on top
    for (const pass of [0, 1]) for (const s of shots) if (s[2] === pass) svg.append(dot(s[0] * S, Math.min(46.5, s[1] + HY) * S, s[2] ? 'made' : 'miss', 7));
    return svg;
  }
  function nbaSpray(box, shots) {
    const zone = (s) => (s[3] ? 'three' : Math.hypot(s[0] - 25, s[1]) <= 8 ? 'paint' : 'mid');
    const z = { paint: [0, 0], mid: [0, 0], three: [0, 0] };
    for (const s of shots) { z[zone(s)][1]++; if (s[2]) z[zone(s)][0]++; }
    box.append(nbaCourt(shots), legend([['var(--pos)', 'Made', false, 'made'], ['var(--neg)', 'Missed', true, 'miss']]),
      zones([[`${z.paint[0]}/${z.paint[1]}`, `At the rim · ${pctOf(...z.paint)}`], [`${z.mid[0]}/${z.mid[1]}`, `Mid-range · ${pctOf(...z.mid)}`], [`${z.three[0]}/${z.three[1]}`, `Threes · ${pctOf(...z.three)}`]]));
  }

  // NHL offensive zone, feet: blue line x 25, goal line x 89, end boards x 100; y -42.5..42.5. Shooter attacks to the right.
  function nhlRink(shots) {
    const S = 6, X0 = 25, W = (100 - X0) * S, H = 85 * S;
    const X = (x) => (x - X0) * S, Y = (y) => (42.5 - y) * S;
    const svg = sv('svg', { viewBox: `-4 -4 ${W + 8} ${H + 8}`, role: 'img', 'aria-label': 'Shot map' });
    svg.append(sv('path', { d: `M 0 0 H ${W - 28 * S} A ${28 * S} ${28 * S} 0 0 1 ${W} ${28 * S} V ${H - 28 * S} A ${28 * S} ${28 * S} 0 0 1 ${W - 28 * S} ${H} H 0 Z`, 'stroke-width': 3, style: 'fill:var(--bg);stroke:var(--line)' }));
    svg.append(sv('line', { x1: 2, x2: 2, y1: 0, y2: H, 'stroke-width': 6, style: 'stroke:#2f5fb3;opacity:.55' }));
    svg.append(sv('line', { x1: X(89), x2: X(89), y1: Y(36), y2: Y(-36), 'stroke-width': 2.5, style: 'stroke:#c0392b;opacity:.55' }));
    for (const fy of [22, -22]) {
      svg.append(sv('circle', { cx: X(69), cy: Y(fy), r: 15 * S, 'stroke-width': 2.5, style: 'fill:none;stroke:#c0392b;opacity:.35' }));
      svg.append(sv('circle', { cx: X(69), cy: Y(fy), r: 1.2 * S, style: 'fill:#c0392b;opacity:.5' }));
    }
    svg.append(sv('path', { d: `M ${X(89)} ${Y(4)} A ${6 * S} ${6 * S} 0 0 0 ${X(89)} ${Y(-4)}`, 'stroke-width': 2, style: 'fill:#4a90d9;fill-opacity:.18;stroke:#c0392b;stroke-opacity:.5' }));
    svg.append(sv('rect', { x: X(89), y: Y(3), width: 3.3 * S, height: 6 * S, 'stroke-width': 3, style: 'fill:none;stroke:var(--ink);opacity:.7' }));
    const kind = { G: 'gold', S: 'made', M: 'miss', B: 'bad' };
    for (const order of ['M', 'B', 'S', 'G']) for (const s of shots) if (s[2] === order && s[0] >= X0 - 1) svg.append(dot(X(Math.max(X0, s[0])), Y(s[1]), kind[s[2]], 6));
    return svg;
  }
  function nhlSpray(box, shots, games) {
    const c = { G: 0, S: 0, M: 0, B: 0 }; for (const s of shots) c[s[2]]++;
    const n = Math.max(1, games);
    box.append(nhlRink(shots), legend([['var(--gold)', 'Goal', false, 'gold'], ['var(--pos)', 'On goal', false, 'made'], ['var(--muted)', 'Missed', true, 'miss'], ['var(--neg)', 'Blocked', false, 'bad']]),
      zones([[String(c.S + c.G), `on goal · ${((c.S + c.G) / n).toFixed(1)} a game`], [String(c.G), 'goals'], [String(c.M + c.B), 'missed or blocked']]));
    const back = shots.filter((s) => s[0] < 25).length;
    if (back) box.append(mk('p', 'gp-foot', `${back} attempt${back === 1 ? '' : 's'} from outside the zone not drawn.`));
  }

  // NFL: lanes (left, middle, right) by air yards for throws and targets; gaps for runs
  const LANES = ['Left', 'Middle', 'Right'];
  function nflField(items, depth, cells) {   // items: [lane, air, kind]; cells: [{lane, lo, hi, fill, label}] drawn underneath
    const W = 360, top = 8, bot = 8, min = -10, max = Math.max(30, Math.min(60, Math.ceil(Math.max(0, ...items.map((i) => i[1])) / 10) * 10 + 5));
    const H = Math.round((max - min) * 5.2) + top + bot;
    const Y = (a) => top + (max - a) / (max - min) * (H - top - bot);
    const svg = sv('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': depth ? 'Pass chart by lane and depth' : 'Chart' });
    svg.append(sv('rect', { x: 0, y: 0, width: W, height: H, rx: 8, style: 'fill:var(--turf-soft)' }));
    for (const c of cells || []) {
      const y1 = Y(Math.min(max, c.hi)), y2 = Y(Math.max(min, c.lo));
      svg.append(sv('rect', { x: c.lane * W / 3 + 1, y: y1 + 1, width: W / 3 - 2, height: y2 - y1 - 2, rx: 4, style: `fill:${c.fill}` }));
      if (c.label) svg.append(st('text', { x: c.lane * W / 3 + W / 3 - 6, y: y1 + 14, 'font-size': 11, 'font-weight': 600, 'text-anchor': 'end', style: 'fill:var(--ink);opacity:.75' }, c.label));
    }
    for (let a = 0; a <= max; a += 10) {
      svg.append(sv('line', { x1: 0, x2: W, y1: Y(a), y2: Y(a), 'stroke-width': a === 0 ? 2.5 : 1, style: `stroke:${a === 0 ? '#2f5fb3' : 'var(--line)'}` }));
      svg.append(st('text', { x: 6, y: Y(a) - 4, 'font-size': 11, style: 'fill:var(--muted)' }, a === 0 ? 'LOS' : `${a} yds`));
    }
    for (const x of [W / 3, 2 * W / 3]) svg.append(sv('line', { x1: x, x2: x, y1: 0, y2: H, 'stroke-dasharray': '3 4', style: 'stroke:var(--muted);opacity:.5' }));
    LANES.forEach((l, i) => svg.append(st('text', { x: W / 6 + i * W / 3, y: H - 10, 'font-size': 12, 'font-weight': 600, 'text-anchor': 'middle', style: 'fill:var(--muted)' }, l)));
    const order = { miss: 0, bad: 1, made: 2, gold: 3 };
    items.map((it, i) => [it, i]).sort((a, b) => order[a[0][2]] - order[b[0][2]]).forEach(([it, i]) => {
      const x = it[0] * W / 3 + 14 + jit(i + 1) * (W / 3 - 28), y = Y(Math.max(min + 1, Math.min(max, it[1] + (jit(i + 7) - 0.5) * 0.9)));
      svg.append(dot(x, y, it[2], 4.2));
    });
    return svg;
  }
  const RES = { C: 'made', I: 'miss', T: 'gold', X: 'bad' };
  function nflPasses(box, rows, who) {   // rows [lane, air, res, (yds), week]
    const t = who === 'qb';
    box.append(nflField(rows.map((r) => [r[0], r[1], RES[r[2]]]), true),
      legend([['var(--pos)', t ? 'Complete' : 'Caught', false, 'made'], ['var(--muted)', 'Incomplete', true, 'miss'], ['var(--gold)', 'Touchdown', false, 'gold'], ['var(--neg)', 'Interception', false, 'bad']]));
    const by = LANES.map((_, i) => rows.filter((r) => r[0] === i));
    const done = (rs) => rs.filter((r) => r[2] === 'C' || r[2] === 'T').length;
    box.append(zones(by.map((rs, i) => [`${done(rs)}/${rs.length}`, `${LANES[i]} · ${pctOf(done(rs), rs.length)}${t ? '' : ` · ${rs.reduce((a, r) => a + (r[3] || 0), 0)} yds`}`])));
    const deep = rows.filter((r) => r[1] >= 20), adot = rows.length ? rows.reduce((a, r) => a + r[1], 0) / rows.length : 0;
    box.append(mk('p', 'gp-foot', `${rows.length} ${t ? 'throws' : 'targets'} · ${adot.toFixed(1)} air yards on average · ${done(deep)}/${deep.length} on throws 20+ yards downfield. Lane and air yards come from play-by-play, so dots are spread inside their lane; the free data has no exact spot${t ? '' : ' or route name'}.`));
  }
  const GAPS = ['L end', 'L tackle', 'L guard', 'Middle', 'R guard', 'R tackle', 'R end'];
  function nflRuns(box, rows) {   // rows [gap 0-6, yds, td, week]
    const W = 364, colW = W / 7, max = Math.max(15, Math.min(40, Math.max(...rows.map((r) => r[1]), 0) + 3)), min = -5, top = 8, H = 300, bot = 30;
    const Y = (v) => top + (max - Math.max(min, Math.min(max, v))) / (max - min) * (H - top - bot);
    const svg = sv('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': 'Runs by gap' });
    svg.append(sv('rect', { x: 0, y: 0, width: W, height: H - bot + 4, rx: 8, style: 'fill:var(--turf-soft)' }));
    for (let v = 0; v <= max; v += 5) {
      svg.append(sv('line', { x1: 0, x2: W, y1: Y(v), y2: Y(v), 'stroke-width': v === 0 ? 2.5 : 1, style: `stroke:${v === 0 ? '#2f5fb3' : 'var(--line)'}` }));
      if (v) svg.append(st('text', { x: 4, y: Y(v) - 3, 'font-size': 10, style: 'fill:var(--muted)' }, `${v}`));
    }
    GAPS.forEach((g, i) => {
      const rs = rows.filter((r) => r[0] === i), cx = colW * i + colW / 2;
      rs.forEach((r, j) => svg.append(dot(cx + (jit(j * 7 + i + 1) - 0.5) * (colW - 14), Y(r[1] + (jit(j + 3) - 0.5) * 0.6), r[2] ? 'gold' : r[1] >= 4 ? 'made' : 'miss', 3.6)));
      if (rs.length) {
        const avg = rs.reduce((a, r) => a + r[1], 0) / rs.length;
        svg.append(sv('line', { x1: cx - colW * 0.38, x2: cx + colW * 0.38, y1: Y(avg), y2: Y(avg), 'stroke-width': 2.5, style: 'stroke:var(--ink)' }));
      }
      svg.append(st('text', { x: cx, y: H - 15, 'font-size': 10, 'text-anchor': 'middle', 'font-weight': 600, style: 'fill:var(--muted)' }, g));
      svg.append(st('text', { x: cx, y: H - 3, 'font-size': 10, 'text-anchor': 'middle', style: 'fill:var(--muted)' }, rs.length ? `${rs.length} · ${(rs.reduce((a, r) => a + r[1], 0) / rs.length).toFixed(1)}` : '—'));
    });
    box.append(svg, legend([['var(--pos)', '4+ yards', false, 'made'], ['var(--muted)', 'Under 4', true, 'miss'], ['var(--gold)', 'Touchdown', false, 'gold'], ['var(--ink)', 'Bar = average']]));
    const L = rows.filter((r) => r[0] < 3), M = rows.filter((r) => r[0] === 3), R = rows.filter((r) => r[0] > 3);
    const ypc = (rs) => (rs.length ? (rs.reduce((a, r) => a + r[1], 0) / rs.length).toFixed(1) : '—');
    box.append(zones([[ypc(L), `left · ${L.length} carries`], [ypc(M), `middle · ${M.length}`], [ypc(R), `right · ${R.length}`]]));
    box.append(mk('p', 'gp-foot', 'Each dot is a designed run, placed in the gap the play-by-play lists (scrambles have none). Under each gap: carries · yards a carry.'));
  }

  // which spray views a player has: [[label, render(box, data, win)]]
  function sprayViews(cfg, d) {
    if (cfg.sport === 'nba') return d && d.length ? [['Shot chart', (b, w) => nbaSpray(b, win(d, w, 4))]] : [];
    if (cfg.sport === 'nhl') return d && d.length ? [['Shot map', (b, w) => nhlSpray(b, win(d, w, 3), w === 'all' ? new Set(d.map((s) => s[3])).size : String(w).startsWith('g:') ? 1 : Math.min(+w, new Set(d.map((s) => s[3])).size))]] : [];
    const v = [], qb = cfg.pos === 'QB';
    if (d && d.p && d.p.length && qb) v.push(['Throws', (b, w) => nflPasses(b, win(d.p, w, 3), 'qb')]);
    if (d && d.t && d.t.length && !qb) v.push(['Targets', (b, w) => nflPasses(b, win(d.t, w, 4), 'tgt')]);
    if (d && d.r && d.r.length >= (cfg.pos === 'RB' ? 1 : 6)) v.push(['Runs', (b, w) => nflRuns(b, win(d.r, w, 3))]);
    if (cfg.pos === 'RB') v.reverse();
    const def = cfg.defData, opp = cfg.opp && def && def[cfg.opp];
    if (opp && d && ((qb && d.p && d.p.length) || (!qb && d.t && d.t.length >= 5))) v.push([`Vs ${cfg.opp}`, (b, w) => nflVs(b, d, opp, def._lg, cfg, win(qb ? d.p : d.t, w, qb ? 3 : 4))]);
    return v;
  }

  // ---------- NFL: his targets or throws against the opponent's defense (Thomas, 2026-12-04) ----------
  // A comparison of past results, not a prediction. Lane x depth and blitz are this season; coverage shells, man/zone and
  // routes are the newest season nflverse has charted (cs), which the view names.
  const SHELL = { COVER_0: 'Cover 0', COVER_1: 'Cover 1', COVER_2: 'Cover 2', '2_MAN': '2-Man', COVER_3: 'Cover 3', COVER_4: 'Cover 4', COVER_6: 'Cover 6', COVER_9: 'Cover 9' };
  const MANLIKE = new Set(['COVER_0', 'COVER_1', '2_MAN']);
  const ROUTE = (r) => r.toLowerCase().replace(/(^|[\s/])\w/g, (c) => c.toUpperCase());
  const ypt = (x) => (x && x[0] ? (x[2] / x[0]).toFixed(1) : '—');
  const rate = (x) => (x && x[0] ? Math.round(100 * x[1] / x[0]) + '%' : '—');
  const sum3 = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
  function vsSec(box, title, sub) { const h = mk('div', 'gp-vsh'); h.append(mk('b', null, title)); if (sub) h.append(mk('small', null, sub)); box.append(h); }
  function shareBars(box, mine, lg, keys, name) {   // horizontal share bars: this defense vs league
    const t = mk('div', 'gp-bars');
    for (const k of keys) {
      const v = mine[k] || 0, l = (lg || {})[k] || 0, r = mk('div', 'gp-bar');
      const tr = mk('span', 'tr'); const f = mk('i'); f.style.width = Math.round(v * 100) + '%'; const lm = mk('em'); lm.style.left = Math.round(l * 100) + '%'; lm.title = 'League average'; tr.append(f, lm);
      r.append(mk('span', 'k', SHELL[k] || (k === 'MAN' ? 'Man' : k === 'ZONE' ? 'Zone' : k)), tr, mk('span', 'v', `${Math.round(v * 100)}%`));
      t.append(r);
    }
    box.append(t, mk('p', 'gp-foot', `Bar = how often ${name} played it. Tick = league average.`));
  }
  function statTable(box, cols, rows) {
    const tw = mk('div', 'gp-tw'), tb = mk('table', 'gp-vt'), hr = mk('tr');
    cols.forEach((c, i) => hr.append(mk('th', i ? null : 'l', c))); tb.append(hr);
    for (const r of rows) { const tr = mk('tr'); if (r.hot) tr.className = 'hot'; r.forEach((c, i) => tr.append(mk('td', i ? null : 'l', c))); tb.append(tr); }
    tw.append(tb); box.append(tw);
  }
  function nflVs(box, d, def, lg, cfg, rows) {
    const qb = cfg.pos === 'QB', O = cfg.opp, nm = cfg.name.split(' ').slice(-1)[0], M = (qb ? d.q : d.m) || {};
    // coverage, man/zone and routes come from the newest season nflverse has charted; say so plainly when it isn't this one
    const CS = def.cs || lg.cs, oldCS = CS && cfg.season && CS < cfg.season;
    const csTag = oldCS ? ` · ${CS} season data` : '';
    if (oldCS) {
      const n = mk('div', 'gp-old');
      n.append(mk('b', null, `Coverage and route sections use ${CS} season data, not ${cfg.season}.`),
        mk('span', null, ` Man/zone, coverage shells and route names for the current season aren't public until it ends. The field overlay and blitz numbers are from ${cfg.season}.`));
      box.append(n);
    }
    // 1. where the defense gives up yards (this season) under his targets
    const cellOf = (arr) => { const o = {}; for (const c of arr || []) o[c[0] + '|' + c[1]] = c; return o; };
    const dc = cellOf(def.cell), lc = cellOf(lg.cell), B = [[-10, 0], [0, 10], [10, 20], [20, 60]];
    const cells = [];
    for (let ln = 0; ln < 3; ln++) for (let bk = 0; bk < 4; bk++) {
      const c = dc[ln + '|' + bk], l = lc[ln + '|' + bk]; if (!c || !l || c[2] < 4) continue;
      const y = c[4] / c[2], ly = l[4] / l[2], diff = y - ly;
      const a = Math.min(0.5, Math.abs(diff) / (bk >= 2 ? 10 : 4) * 0.5);
      cells.push({ lane: ln, lo: B[bk][0], hi: B[bk][1], fill: diff >= 0 ? `rgba(31,140,70,${a})` : `rgba(190,60,45,${a})`, label: `${y.toFixed(1)} y/t` });
    }
    vsSec(box, `${nm}'s ${qb ? 'throws' : 'targets'} over where ${O} gives up yards${cfg.season ? ` · ${cfg.season}` : ''}`, `This season (${cfg.season || 'current'}). Shading: green = ${O} allows more yards a target than the league there, red = fewer.`);
    box.append(nflField(rows.map((r) => [r[0], r[1], RES[r[2]]]), true, cells),
      legend([['var(--pos)', qb ? 'Complete' : 'Caught', false, 'made'], ['var(--muted)', 'Incomplete', true, 'miss'], ['var(--gold)', 'Touchdown', false, 'gold'], ['var(--neg)', 'Interception', false, 'bad']]));
    // 2. blitz (this season)
    if (def.bz != null) {
      vsSec(box, `Blitz${cfg.season ? ` · ${cfg.season}` : ''}`, 'This season, FTN charting: a blitz is any play where they sent at least one extra rusher (a linebacker or DB).');
      const z = [[`${Math.round(def.bz * 100)}%`, `${O} blitz rate · league ${Math.round((lg.bz || 0) * 100)}%`], [String(def.rush), `rushers a dropback · league ${lg.rush}`]];
      box.append(zones(z));
      if (M.bz) statTable(box, ['', qb ? 'Comp/Att' : 'Catch/Tgt', qb ? 'Comp %' : 'Catch %', qb ? 'Yds/att' : 'Yds/tgt'], [
        Object.assign([`Vs blitz`, `${M.bz[0][1]}/${M.bz[0][0]}`, rate(M.bz[0]), ypt(M.bz[0])], { hot: def.bz > (lg.bz || 0) }),
        Object.assign([`No blitz`, `${M.bz[1][1]}/${M.bz[1][0]}`, rate(M.bz[1]), ypt(M.bz[1])], { hot: def.bz <= (lg.bz || 0) })]);
    }
    // 3. coverage (newest charted season)
    if (def.mz) {
      const cs = def.cs || lg.cs, manTop = (def.mz.MAN || 0) > (lg.mz && lg.mz.MAN || 0);
      vsSec(box, `Coverage${csTag}`, oldCS ? `${cs} season (last season), not ${cfg.season}: the newest coverage charting nflverse has published. ${O}'s scheme and players may have changed since.` : `${cs} season charting (nflverse).`);
      shareBars(box, def.mz, lg.mz, ['ZONE', 'MAN'], O);
      const shells = Object.keys(SHELL).filter((k) => (def.cov || {})[k] >= 0.04).sort((a, b) => def.cov[b] - def.cov[a]);
      shareBars(box, def.cov || {}, lg.cov, shells, O);
      if (M.mz) {
        const r = [['Zone', 'ZONE'], ['Man', 'MAN']].filter(([, k]) => M.mz[k]).map(([l, k]) => Object.assign([l, `${M.mz[k][1]}/${M.mz[k][0]}`, rate(M.mz[k]), ypt(M.mz[k])], { hot: (def.mz[k] || 0) >= 0.5 }));
        for (const k of shells) if (M.cv && M.cv[k]) r.push(Object.assign([`  ${SHELL[k]}`, `${M.cv[k][1]}/${M.cv[k][0]}`, rate(M.cv[k]), ypt(M.cv[k])], { hot: k === shells[0] }));
        box.append(mk('p', 'gp-sub', `${cfg.name} by coverage in the ${M.cs || cs} season${oldCS ? ' (last season)' : ''}. Highlighted = what ${O} played most.`));
        statTable(box, ['', qb ? 'Comp/Att' : 'Catch/Tgt', qb ? 'Comp %' : 'Catch %', qb ? 'Yds/att' : 'Yds/tgt'], r);
      } else box.append(mk('p', 'gp-foot', `No ${cs} coverage charting for ${cfg.name} (he may not have played that season).`));
      // 4. routes vs man and zone (receivers)
      if (M.rt && !qb) {
        const rs = Object.entries(M.rt).map(([k, [mn, zn]]) => [k, mn, zn, sum3(mn, zn)]).filter((x) => x[3][0] >= 2).sort((a, b) => b[3][0] - a[3][0]).slice(0, 10);
        if (rs.length) {
          vsSec(box, `His routes vs ${manTop ? 'man' : 'zone'}-heavy ${O}${csTag}`, `${M.cs} season${oldCS ? ' (last season)' : ''}: targets on each route, split by the coverage he saw. ${O} played zone ${Math.round((def.mz.ZONE || 0) * 100)}% of the time.`);
          statTable(box, ['Route', 'Vs zone', 'Yds/tgt', 'Vs man', 'Yds/tgt'], rs.map(([k, mn, zn]) => Object.assign([ROUTE(k), `${zn[1]}/${zn[0]}`, ypt(zn), `${mn[1]}/${mn[0]}`, ypt(mn)], { hot: (manTop ? mn : zn)[0] >= 3 && (manTop ? mn : zn)[2] / (manTop ? mn : zn)[0] >= 9 })));
          box.append(mk('p', 'gp-foot', `Catches/targets on throws to him on that route. Highlighted = 3+ targets and 9+ yards a target against ${manTop ? 'man' : 'zone'}, the coverage ${O} leans on.`));
        }
      }
    }
    box.append(mk('p', 'gp-foot', 'A side-by-side of past results, not a prediction. Lane and depth come from play-by-play; nflverse has no exact field spot.'));
  }
  // window: 'all' or the last N games, by the game key at index k of each row
  function win(rows, w, k) {
    if (w === 'all') return rows;
    if (String(w).startsWith('g:')) return rows.filter((r) => String(r[k]) === w.slice(2));   // one game
    const keys = [...new Set(rows.map((r) => r[k]))];
    const keep = new Set(keys.slice(-Number(w)));
    return rows.filter((r) => keep.has(r[k]));
  }
  function renderSpray(box, cfg) {
    box.innerHTML = ''; box.append(mk('div', 'gp-empty', 'Loading…'));
    Promise.all([sprayData(cfg.sport, cfg.spray.team), cfg.sport === 'nfl' && cfg.opp ? defData() : null]).then(([all, def]) => {
      cfg.defData = def;
      const views = sprayViews(cfg, all[String(cfg.spray.id)]);
      box.innerHTML = '';
      if (!views.length) { box.append(mk('div', 'gp-empty', 'No charted plays for him this season yet.')); return; }
      let vi = 0, w = cfg.pick ? 'g:' + cfg.pick.key : 'all';
      const seg = mk('div', 'gp-seg'), out = mk('div');
      const draw = () => {
        seg.innerHTML = '';
        if (views.length > 1) views.forEach(([l], i) => { const b = mk('button', i === vi ? 'on' : '', l); b.type = 'button'; b.onclick = () => { vi = i; draw(); }; seg.append(b); });
        if (cfg.pick) { const b = mk('button', w === 'g:' + cfg.pick.key ? 'on' : '', cfg.pick.label); b.type = 'button'; b.title = 'One game (tap a bar above to change)'; b.onclick = () => { w = 'g:' + cfg.pick.key; draw(); }; seg.append(b); }
        [['all', 'Season'], ['10', 'Last 10'], ['5', 'Last 5']].forEach(([k, l]) => { const b = mk('button', k === w ? 'on' : '', l); b.type = 'button'; b.onclick = () => { w = k; if (cfg.pick && cfg.onUnpick) cfg.onUnpick(); draw(); }; seg.append(b); });
        requestAnimationFrame(() => { const on = [...seg.querySelectorAll('.on')].pop(); if (on) seg.scrollLeft = Math.max(0, on.offsetLeft - seg.offsetLeft - 40); });
        out.innerHTML = ''; SP_BOX = box; views[vi][1](out, w); SP_BOX = null;
      };
      box.append(seg, out); draw();
    });
  }

  // ---------- the card ----------
  // cfg = { sport, name, team, pos, sub, extra: [nodes],
  //   markets: [{ key, label, unit, step, games: [{lbl, v}] oldest first, line?: default line }], cur: market key, line, side,
  //   lines: (key) => [{line, side, p, price, alt}] tonight's board lines for that stat, book: book name,
  //   table: { cols: [[header, key|null]], rows: [[cells...]] newest first, dnp: [row index -> text] }, allLbl, foot,
  //   spray: { id, team } | null, split: index where his current team starts, splitLbl }
  function open(cfg) {
    const prev = document.activeElement;
    const [c1, t1] = color(cfg.sport, cfg.team), c2 = color(cfg.sport, cfg.team)[1];
    const ov = mk('div', 'gp-ov'), pn = mk('div', 'gp');
    pn.setAttribute('role', 'dialog'); pn.setAttribute('aria-modal', 'true'); pn.setAttribute('aria-label', `${cfg.name} player card`);
    pn.style.setProperty('--c1', c1); pn.style.setProperty('--c2', /^#?f{3,6}$/i.test(c2.replace('#', '')) || c2.toLowerCase() === '#ffffff' ? 'rgba(255,255,255,.22)' : c2); pn.style.setProperty('--t1', t1 && t1.toLowerCase() !== c1.toLowerCase() ? (lum(c1) > 0.6 ? '#111' : '#fff') : '#fff');
    const close = () => { ov.remove(); document.removeEventListener('keydown', esc); if (prev && prev.isConnected) prev.focus(); };
    const esc = (e) => { if (e.key === 'Escape') close(); };
    document.addEventListener('keydown', esc); ov.onclick = (e) => { if (e.target === ov) close(); };
    const band = mk('div', 'gp-band'), who = mk('div');
    who.append(mk('h2', null, cfg.name), mk('small', null, cfg.sub || ''));
    const x = mk('button', 'gp-x', '×'); x.type = 'button'; x.setAttribute('aria-label', 'Close'); x.onclick = close;
    band.append(mk('div', 'gp-tm', cfg.team), who, x); pn.append(band);
    if (cfg.extra && cfg.extra.filter(Boolean).length) { const ex = mk('div', 'gp-extra'); ex.append(...cfg.extra.filter(Boolean)); pn.append(ex); }

    const M = cfg.markets.filter((m) => m.games.some((g) => g.v != null));
    let mi = Math.max(0, M.findIndex((m) => m.key === cfg.cur)), line = null, side = cfg.side === 'Under' ? 'Under' : 'Over';
    const defLine = (m, first) => {
      if (first && cfg.line != null && m.key === cfg.cur) return cfg.line;
      const bl = (cfg.lines ? cfg.lines(m.key) : []).filter((l) => !l.alt);
      if (bl.length) return bl[0].line;
      if (m.line != null) return m.line;
      const med = median(m.games.filter((g) => g.v != null).map((g) => g.v));
      return med == null ? 0.5 : Math.max(0.5, Math.floor(med) + 0.5);
    };
    if (M.length) line = defLine(M[mi], true);
    const seg = mk('div', 'gp-seg'), ctl = mk('div', 'gp-ctl'), lines = mk('div', 'gp-lines'), chart = mk('div', 'gp-chart'), kpi = mk('div', 'gp-kpi'), board = mk('div', 'gp-board');
    const out = mk('output'), minus = mk('button', null, '−'), plus = mk('button', null, '+'), step = mk('div', 'gp-step'), sd = mk('div', 'gp-side');
    minus.type = plus.type = 'button'; minus.setAttribute('aria-label', 'Lower line'); plus.setAttribute('aria-label', 'Raise line');
    step.append(minus, out, plus);
    const sideB = ['Over', 'Under'].map((s) => { const b = mk('button', null, s); b.type = 'button'; b.onclick = () => { side = s; draw(); }; sd.append(b); return b; });
    ctl.append(step, sd);
    minus.onclick = () => { const m = M[mi]; line = Math.max(0.5, +(line - (m.step || 1)).toFixed(1)); draw(); };
    plus.onclick = () => { const m = M[mi]; line = +(line + (m.step || 1)).toFixed(1); draw(); };
    if (M.length) pn.append(seg, ctl, lines, chart, kpi, board);
    else pn.append(mk('div', 'gp-empty', 'No games for him this season yet.'));

    let refreshLog = null, pickTab = null;   // the game log's hit colors follow the chosen stat, line and side
    function draw() {
      const m = M[mi]; seg.innerHTML = '';
      M.forEach((mm, i) => { const b = mk('button', i === mi ? 'on' : '', mm.label); b.type = 'button'; b.onclick = () => { if (i !== mi) { mi = i; line = defLine(M[mi]); } draw(); }; seg.append(b); });
      requestAnimationFrame(() => { const on = seg.querySelector('.on'); if (on) seg.scrollLeft = Math.max(0, on.offsetLeft - seg.offsetLeft - 14); });
      out.textContent = String(line); sideB.forEach((b) => b.classList.toggle('on', b.textContent === side));
      const bl = cfg.lines ? cfg.lines(m.key) : [];
      lines.innerHTML = '';
      if (bl.length) {
        lines.append(mk('span', null, 'Tonight:'));
        bl.slice(0, 14).forEach((l) => {
          const b = mk('button', Math.abs(l.line - line) < 0.01 && l.side === side ? 'on' : '', `${l.alt ? Math.round(l.line + 0.5) + '+' : (l.side === 'Under' ? 'U ' : 'O ') + l.line} · ${pc(l.p)}`);
          b.type = 'button'; b.onclick = () => { line = l.line; side = l.side; draw(); }; lines.append(b);
        });
      }
      chart.innerHTML = '';
      const pickI = cfg.pick ? m.games.findIndex((g) => String(g.key) === String(cfg.pick.key)) : -1;
      chart.append(bars(m.games, line, side, { split: cfg.split, splitLbl: cfg.splitLbl, aria: `${m.label} by game against ${side} ${line}`, sel: pickI >= 0 ? pickI : null,
        onPick: cfg.spray ? (i) => { const g = m.games[i]; cfg.pick = { key: g.key, label: `${cfg.keyLbl ? cfg.keyLbl(g.key) : String(g.key).replace('-', '/')} ${g.lbl}` }; draw(); if (pickTab) pickTab(); } : null }));
      if (cfg.spray && m.games.some((g) => g.key != null)) chart.title = 'Tap a bar to see that game in the spray chart';
      const v = m.games.map((g) => g.v).filter((q) => q != null);
      const cnt = (xs) => `${xs.filter((q) => hitOf(q, line, side)).length}/${xs.length}`;
      const l5 = v.slice(-5), r5 = l5.filter((q) => hitOf(q, line, side)).length / (l5.length || 1);
      kpi.innerHTML = '';
      [[cnt(l5), 'Last 5', r5 >= 0.6 ? 'pos' : r5 <= 0.4 ? 'neg' : ''], [cnt(v.slice(-10)), 'Last 10'], [cnt(v), cfg.allLbl || 'Season'], [fmtNum(median(v)), 'Median']]
        .forEach(([b, s, c]) => { const d = mk('div'); const bb = mk('b', null, b); if (c) bb.style.color = `var(--${c})`; d.append(bb, mk('small', null, s)); kpi.append(d); });
      const hit = bl.find((l) => Math.abs(l.line - line) < 0.01 && l.side === side);
      board.innerHTML = ''; board.className = 'gp-board' + (hit ? '' : ' none');
      if (hit) {
        const t = mk('span'); t.append(`Board chance, ${hit.alt ? Math.round(hit.line + 0.5) + '+ ' + m.unit : side + ' ' + line}`);
        t.append(mk('small', null, hit.price != null ? `${cfg.book || 'Book'} ${fmtOdds(hit.price)} · break-even ${pc(imp(hit.price))}` : `not offered at ${cfg.book || 'your book'}`));
        board.append(t, mk('b', null, pc(hit.p)));
      } else board.append(mk('span', null, bl.length ? `No board line at ${side} ${line}. The bars show how often it would have hit.` : `No ${m.label.toLowerCase()} line on the board tonight. The bars show how often ${side} ${line} would have hit.`));
      if (refreshLog) refreshLog();
    }
    if (M.length) draw();

    // tabs: game log, spray chart
    const tabs = mk('div', 'gp-tabs'), body = mk('div', 'gp-body');
    const T = [['Game log', () => logTable(body, cfg, M[mi] ? { key: M[mi].key, line, side } : {})]];
    if (cfg.spray) T.push([cfg.sprayLbl || 'Spray chart', () => { const b = mk('div', 'gp-sp'); body.append(b); renderSpray(b, cfg); }]);
    let ti = cfg.tab === 'spray' && cfg.spray ? 1 : 0;
    const showTab = () => { tabs.innerHTML = ''; T.forEach(([l], i) => { const b = mk('button', i === ti ? 'on' : '', l); b.type = 'button'; b.onclick = () => { ti = i; showTab(); }; tabs.append(b); }); body.innerHTML = ''; T[ti][1](); };
    refreshLog = () => { if (ti === 0) { body.innerHTML = ''; T[0][1](); } };
    // a tapped bar opens that game's spray chart; Season / Last 10 / Last 5 there clear the pick
    pickTab = () => { if (T[1]) { ti = 1; showTab(); tabs.scrollIntoView({ behavior: 'smooth', block: 'start' }); } };
    cfg.onUnpick = () => { cfg.pick = null; draw(); };
    pn.append(tabs, body); showTab();
    if (cfg.foot) pn.append(mk('p', 'gp-foot', cfg.foot));
    ov.append(pn); document.body.append(ov); x.focus();
  }
  function lum(hex) { const h = hex.replace('#', ''); const n = parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h, 16); return (0.299 * (n >> 16 & 255) + 0.587 * (n >> 8 & 255) + 0.114 * (n & 255)) / 255; }
  const fmtNum = (v) => (v == null ? '—' : Number.isInteger(v) ? String(v) : v.toFixed(1));
  function logTable(body, cfg, cur) {
    const t = cfg.table; if (!t) return;
    const key = cur.key, tw = mk('div', 'gp-tw'), tb = mk('table'), hr = mk('tr');
    t.cols.forEach(([h], i) => hr.append(mk('th', i < 2 ? 'l' : null, h))); tb.append(hr);
    t.rows.forEach((r) => {
      const tr = mk('tr');
      if (r.dnp) { tr.append(mk('td', 'l', r[0]), mk('td', 'l', r[1])); const d = mk('td', 'dnp', r.dnp); d.colSpan = t.cols.length - 2; tr.append(d); }
      else r.forEach((c, i) => tr.append(mk('td', (i < 2 ? 'l' : '') + (t.cols[i][1] === key && c != null && cur.line != null ? (hitOf(Number(c), cur.line, cur.side) ? ' hit' : ' miss') : ''), c == null ? '—' : String(c))));
      tb.append(tr);
    });
    tw.append(tb); body.append(tw);
  }

  window.GGP = { open, strip, bars };
})();
