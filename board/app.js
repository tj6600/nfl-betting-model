const D = JSON.parse(document.getElementById('td-data').textContent);
// games that have kicked off: DraftKings pulls pregame lines at kickoff, so their legs leave suggestions and the DraftKings link
const STARTS = D.starts || {};
const started = (game) => !!STARTS[game] && Date.parse(STARTS[game]) <= Date.now();
const TD = D.players.map((p) => ({ ...p, opps: p.carries + p.targets, edge: p.book == null ? null : p.model - p.book }));
const YD = D.yards || [];
const headStep = (p) => {
  const v = p.steps.filter((x) => x.cat === 'Value'); if (v.length) return v.reduce((a, b) => (b.ev > a.ev ? b : a));
  const l = p.steps.filter((x) => x.cat === 'Likely hit'); if (l.length) return l[l.length - 1];
  return p.steps.reduce((a, b) => (Math.abs(b.p - 0.5) < Math.abs(a.p - 0.5) ? b : a));
};
const MS = (D.milestones || []).map((p) => { const h = headStep(p); return { ...p, head: h, p: h.p, ev: Math.max(...p.steps.map((x) => x.ev)) }; });
// picked games (Thomas, 2026-12-04): any mix of games and windows; empty = the whole week. state.game is the one picked game, else 'all'.
const state = { tab: 'td', cat: 'all', game: 'all', picked: new Set(), pos: 'all', q: '', sort: null, small: true, open: null };
const TABS = [['td', 'Touchdowns'], ['rush', 'Rushing yards'], ['rec', 'Receiving yards']].concat(YD.some((p) => p.market === 'recs') ? [['recs', 'Receptions']] : []).concat(YD.some((p) => p.market === 'pass') ? [['pass', 'Passing yards']] : []).concat(MS.length ? [['ms', 'Milestones']] : []).concat(D.legs ? [['parlay', 'Parlay builder'], ['sim', 'Simulation']] : []).concat(D.wx && (D.wx.games || []).length ? [['wx', 'Weather']] : []).concat(D.record ? [['record', 'Model record']] : []).concat(D.blind ? [['test', `Week ${D.blind.week} test`]] : []);
const PILL = { 'TD value': 'value', 'Value': 'value', 'Most likely': 'likely', 'Check role': 'check', 'Likely hit': 'likely' };
const fmtOdds = (o) => o == null ? '—' : (o > 0 ? '+' : '') + o;
const el = (tag, cls, txt) => { const e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; };
// team colors (Thomas, 2026-12-04; board/site/teams.js): a game's teams shown in their colors; plain text if teams.js didn't load
const tg = (g) => (window.GGT ? GGT.pill('nfl', g) : document.createTextNode(g));
const tx = (tag, cls, pre, g, post) => { const e = el(tag, cls); e.append(pre || '', tg(g), post || ''); return e; };
const DAY = { Thursday: 'Thu', Sunday: 'Sun', Monday: 'Mon', Saturday: 'Sat', Friday: 'Fri' };
const clock = (t) => { const [h, m] = t.split(':').map(Number); return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}`; };
const pct = (v) => (v * 100).toFixed(0) + '%';
const games = [...new Map(TD.map((p) => [p.game, p])).values()].sort((a, b) => (a.day + a.time).localeCompare(b.day + b.time));
const impOf = Object.fromEntries(TD.map((p) => [p.team, p.imp]));

const CONF = {
  td: {
    lede: 'Each player\'s chance to score a rushing or receiving touchdown, set against sportsbook odds. Pick a game, filter by position, or open a player to see why.',
    cats: [['all', 'All players'], ['TD value', 'TD value'], ['Most likely', 'Most likely'], ['Check role', 'Check role']],
    pos: ['all', 'RB', 'WR', 'TE', 'QB'],
    sorts: [['model', 'Sort: chance to score'], ['edge', 'Sort: model minus book'], ['ev', 'Sort: expected value'], ['odds', 'Sort: longest odds']],
    legend: '<span><i style="width:22px;height:8px;border-radius:4px;background:var(--turf)"></i>Model chance</span><span><i style="width:2px;height:14px;background:var(--tick)"></i>Book chance (includes their margin)</span><span><span class="pill value">TD value</span></span><span><span class="pill likely">Most likely</span></span><span><span class="pill check">Check role</span></span>',
    foot: 'The touchdown model learns from each player\'s recent red-zone and goal-line work, carries and targets, his share among teammates at his position, games he missed, the opponent\'s touchdowns allowed to his position, and his team\'s expected points. It was well calibrated on 2024 and 2025 games, but there are no past touchdown odds to test it against. "Small roles" means fewer than 3 carries plus targets a game; long odds there produce big but unrealistic EV numbers. The depth chart is shown and flags Check role when it has moved a player down. Pick a game to see every active QB, RB, WR and TE on both teams, including depth-chart players with no touches yet (players on injured reserve are left out).',
  },
  rush: {
    lede: 'Each player\'s projected rushing yards against the over/under lines. The bar shows the model\'s likely range, its median and the line. Open a player to see every book\'s line.',
    cats: [['all', 'All players'], ['Value', 'Value'], ['Check role', 'Check role']],
    pos: ['all', 'RB', 'WR'],
    sorts: [['ev', 'Sort: expected value'], ['chance', 'Sort: chance of lean'], ['gap', 'Sort: projection vs line'], ['line', 'Sort: line']],
  },
  rec: {
    lede: 'Each player\'s projected receiving yards against the over/under lines. The bar shows the model\'s likely range, its median and the line. Open a player to see every book\'s line.',
    cats: [['all', 'All players'], ['Value', 'Value'], ['Check role', 'Check role']],
    pos: ['all', 'WR', 'TE', 'RB'],
    sorts: [['ev', 'Sort: expected value'], ['chance', 'Sort: chance of lean'], ['gap', 'Sort: projection vs line'], ['line', 'Sort: line']],
  },
  recs: {
    lede: 'Each player\'s projected catches against the receptions over/under lines. The bar shows the model\'s likely range, its median and the line. Open a player to see every book\'s line.',
    cats: [['all', 'All players'], ['Value', 'Value'], ['Check role', 'Check role']],
    pos: ['all', 'WR', 'TE', 'RB'],
    sorts: [['ev', 'Sort: expected value'], ['chance', 'Sort: chance of lean'], ['gap', 'Sort: projection vs line'], ['line', 'Sort: line']],
  },
  pass: {
    lede: 'Each starting quarterback\'s projected passing yards against the over/under lines. The bar shows the model\'s likely range, its median and the line. Open a player to see every book\'s line.',
    cats: [['all', 'All players'], ['Value', 'Value'], ['Check role', 'Check role']],
    pos: ['all'],
    sorts: [['ev', 'Sort: expected value'], ['chance', 'Sort: chance of lean'], ['gap', 'Sort: projection vs line'], ['line', 'Sort: line']],
  },
  ms: {
    lede: 'Chances to reach milestones, like 40+ receiving yards, 50+ rushing or 5+ receptions, priced against the books\' alternate lines. Each chip is one milestone and its chance. Open a player for every milestone with its best price.',
    cats: [['all', 'All players'], ['Likely hit', 'Likely hit'], ['Value', 'Value']],
    pos: ['all', 'rush', 'rec', 'recs'].concat(MS.some((p) => p.market === 'pass') ? ['pass'] : []),
    sorts: [['sure', 'Sort: surest hit'], ['ev', 'Sort: best EV'], ['median', 'Sort: projected yards']],
  },
};
const SEG = { all: 'All', rush: 'Rushing', rec: 'Receiving', recs: 'Receptions', pass: 'Passing' };
const MS_LEGEND = '<span><i style="width:22px;height:12px;border-radius:4px;background:color-mix(in srgb, var(--turf) 70%, transparent)"></i>Darker chip = likelier</span><span><span class="pill likely">Likely hit</span> 80%+ chance</span><span><span class="pill value">Value</span> 5%+ EV at the best price</span>';
const MS_FOOT = 'Each chance blends the yards model 50/50 with the books\' own chance (their alternate-line price with an estimated 6% margin taken out). Likely hit means 80%+ for a regular with no role flags. Expect most likely hits to show a small negative EV: books price heavy favorites like -400 to -1800 with extra margin, so a likely hit is safe for a parlay leg but rarely value on its own. Value needs 5%+ EV and at least two books offering the milestone.';
const YARDS_LEGEND = '<span><i style="width:26px;height:8px;border-radius:3px;background:var(--bar)"></i>Middle half of outcomes</span><span><i style="width:3px;height:14px;background:var(--turf)"></i>Model median</span><span><i style="width:2px;height:14px;background:var(--tick)"></i>Book line</span><span><span class="pill value">Value</span></span><span><span class="pill check">Check role</span></span>';
const PASS_FOOT = 'The passing model projects each expected starter from his recent passing yards and attempts, his team\'s expected points and margin (teams that trail throw more), and the passing yards the defense has allowed lately. Fit on earlier seasons and tested on the next, it missed by 53 to 57 yards a game in 2024, 2025 and 2026, against 56 to 60 for the QB\'s season average. On past DraftKings lines the model alone was overconfident (it said 64% where 53% hit), so the chance shown blends it 50/50 with the books\' no-vig chance. Value needs 60%+ and 5%+ EV at DraftKings\' line and price: on 2025 DraftKings lines (weeks 7 and 12), picks at 60%+ went 37-27 while 57-60% ones gave the profit back. The starter is whoever started the team\'s latest game and is on the active roster; check the news for late QB changes.';
const RECS_FOOT = 'The receptions model uses the same inputs as the yards model (recent catches, targets, his share at his position, team expected points and margin, and catches the defense allows to his position), fit on the catch count. Fit on earlier seasons and tested on the next, it missed by 1.40 to 1.45 catches a game in 2024, 2025 and 2026, against 1.44 to 1.48 for his recent average, and its over/under chances were well calibrated. Catches are lopsided too, so unders hit a bit more often than averages suggest. On past DraftKings lines the model alone was overconfident (it said 64% where 53% hit), so the chance shown blends it 50/50 with the books\' no-vig chance. Value needs 60%+ and 5%+ EV at DraftKings\' line and price: on 2025 DraftKings lines (weeks 7 and 12), picks at 60%+ went 37-27 while 57-60% ones gave the profit back. "Small roles" means under 3 targets a game.';
const YARDS_FOOT = 'The yards model projects each player from his recent yards and usage, his recent role, his team\'s expected points and margin (teams that lead run more), and the opponent\'s yards allowed to his position. It beat each player\'s recent average on 2024 and 2025 games, and its over/under chances were well calibrated there. Yards are lopsided: a few big games pull the average up, so the median is usually below the average and unders win a bit more often than averages suggest. On past DraftKings lines the model alone was overconfident (it said 64% where 53% hit), so the chance shown blends it 50/50 with the books\' no-vig chance. Value needs 60%+ and 5%+ EV at DraftKings\' line and price: on 2025 DraftKings lines (weeks 7 and 12), picks at 60%+ went 37-27 while 57-60% ones gave the profit back. Check role means he missed his last game, the depth chart moved him down, or the model and line are more than 25% apart (the books likely know something). "Small roles" means under 8 carries or 3 targets a game.';

// Rushing, receiving, receptions, passing and milestones share one "Props" dropdown tab (Thomas, 2026-12-06).
const PROP_TABS = ['rush', 'rec', 'recs', 'pass', 'ms'];
function propsTab() {
  const xs = TABS.filter(([k]) => PROP_TABS.includes(k)), on = PROP_TABS.includes(state.tab);
  const cur = xs.find(([k]) => k === state.tab);
  const w = el('span', 'tab tabdd'); w.setAttribute('role', 'tab'); w.setAttribute('aria-selected', on);
  w.append(el('span', null, 'Props'));
  if (cur) w.append(el('span', 'sub', cur[1].replace(/ yards$/, ' yds')));
  w.append(el('span', 'car', '\u25BE'));
  const sel = document.createElement('select'); sel.setAttribute('aria-label', 'Props: pick a prop type');
  const ph = el('option', null, 'Props'); ph.value = ''; ph.disabled = true; sel.append(ph);
  for (const [k, label] of xs) { const o = el('option', null, label); o.value = k; sel.append(o); }
  sel.value = on ? state.tab : '';
  sel.onchange = () => { const k = sel.value; if (!k || state.tab === k) return; state.tab = k; state.cat = 'all'; state.pos = 'all'; state.sort = null; state.open = null; render(); };
  w.append(sel);
  return w;
}
// Two sections (Thomas, 2026-12-19, test site): Research holds every stats/info view (touchdowns, props, simulation,
// weather, record, the parlay builder) as sub-tabs; Parlays holds only the slips the site suggests, by game window.
const TOP = [['parlays', 'Parlays'], ['research', 'Research']];
try { state.top = localStorage.getItem('nfl-top') === 'research' ? 'research' : 'parlays'; } catch (e) { state.top = 'parlays'; }
function setTop(k) { state.top = k; try { localStorage.setItem('nfl-top', k); } catch (e) {} }
function renderTabs() {
  const top = document.getElementById('tabs'); top.replaceChildren();
  for (const [k, label] of TOP) {
    const b = el('button', 'tab', label); b.type = 'button'; b.setAttribute('role', 'tab'); b.setAttribute('aria-selected', state.top === k);
    b.onclick = () => { if (state.top === k) return; setTop(k); state.open = null; render(); window.scrollTo({ top: 0 }); };
    top.append(b);
  }
  const box = document.getElementById('subtabs'); box.replaceChildren();
  if (state.top !== 'research') return;
  let propsDone = false;
  for (const [k, label0] of TABS) {
    if (PROP_TABS.includes(k)) { if (!propsDone) { box.append(propsTab()); propsDone = true; } continue; }
    const label = k === 'parlay' ? 'Build your own' : label0;
    const b = el('button', 'tab', label); b.type = 'button'; b.setAttribute('role', 'tab'); b.setAttribute('aria-selected', state.tab === k);
    b.onclick = () => { if (state.tab === k) return; state.tab = k; state.cat = 'all'; state.pos = 'all'; state.sort = null; state.open = null; render(); };
    box.append(b);
  }
}
function setPicked(gs) { state.picked = new Set(gs); state.game = state.picked.size === 1 ? [...state.picked][0] : 'all'; }
const picked = (g) => !state.picked.size || state.picked.has(g);
function renderGames() {
  const box = document.getElementById('games'); box.replaceChildren();
  const all = el('button', 'game'); all.type = 'button'; all.append(el('span', 'm', 'All games'), el('span', 't', `${games.length} games`));
  all.setAttribute('aria-pressed', !state.picked.size); all.onclick = () => { setPicked([]); state.open = null; render(); };
  box.dataset.multi = '1';   // gamedrop.js: the list stays open while games are ticked
  box.append(all);
  for (const g of games) {
    const b = el('button', 'game'); b.type = 'button';
    const kick = `${DAY[g.weekday] || g.weekday} ${clock(g.time)} ET`;
    if (window.GGT) { b.classList.add('tg'); b.setAttribute('aria-label', `${g.away} at ${g.home}, ${kick}`); b.append(GGT.chip('nfl', g.away, g.home), el('span', 't', kick)); }
    else b.append(el('span', 'm', `${g.away} @ ${g.home}`), el('span', 't', kick));
    const wx = (D.weather || {})[g.game];
    if (wx && wx.desc !== 'Indoors' && wx.desc !== 'No forecast yet') { const t = el('span', 't' + (wx.note ? ' wxbad' : ''), wx.desc); t.title = wx.note ? `Projections adjusted: ${wx.note}` : 'No weather adjustment'; b.append(t); if (b.hasAttribute('aria-label')) b.setAttribute('aria-label', `${b.getAttribute('aria-label')}, ${wx.desc}`); }
    b.setAttribute('aria-pressed', state.picked.has(g.game));
    b.onclick = () => { const s = new Set(state.picked); if (s.has(g.game)) s.delete(g.game); else s.add(g.game); setPicked(s); state.open = null; if (typeof PS !== 'undefined') PS.note = ''; render(); };
    box.append(b);
  }
}
function renderCats(base) {
  const box = document.getElementById('cats'); box.replaceChildren();
  for (const [k, label] of CONF[state.tab].cats) {
    const n = k === 'all' ? base.length : base.filter((p) => p.cat === k).length;
    const b = el('button', 'chip'); b.type = 'button'; b.append(el('span', null, label), el('b', null, String(n)));
    b.setAttribute('aria-pressed', state.cat === k); b.onclick = () => { state.cat = k; state.open = null; render(); };
    box.append(b);
  }
}
function renderPos() {
  const box = document.getElementById('pos'); box.replaceChildren();
  for (const k of CONF[state.tab].pos) {
    const b = el('button', null, SEG[k] && (state.tab === 'ms' || k === 'all') ? SEG[k] : k); b.type = 'button';
    b.setAttribute('aria-pressed', state.pos === k); b.onclick = () => { state.pos = k; state.open = null; render(); };
    box.append(b);
  }
}
function renderSort() {
  const sel = document.getElementById('sort'); const opts = CONF[state.tab].sorts;
  if (!state.sort) state.sort = opts[0][0];
  sel.replaceChildren(...opts.map(([v, l]) => { const o = el('option', null, l); o.value = v; return o; }));
  sel.value = state.sort;
}
const SORTS = {
  model: (a, b) => b.model - a.model,
  edge: (a, b) => (b.edge ?? -999) - (a.edge ?? -999),
  ev: (a, b) => (b.ev ?? -999) - (a.ev ?? -999),
  odds: (a, b) => (b.best ?? -1e9) - (a.best ?? -1e9),
  chance: (a, b) => b.p - a.p,
  gap: (a, b) => Math.abs(b.gap) - Math.abs(a.gap),
  line: (a, b) => b.line - a.line,
  sure: (a, b) => (b.cat === 'Likely hit') - (a.cat === 'Likely hit') || b.head.m * (b.cat ? 1 : 0) - a.head.m * (a.cat ? 1 : 0) || b.p - a.p,
  median: (a, b) => b.median - a.median,
};
function filtered() {
  const q = state.q.trim().toLowerCase();
  const src = state.tab === 'td' ? TD : state.tab === 'ms' ? MS : YD.filter((p) => p.market === state.tab);
  // touchdowns for one game: list every active QB/RB/WR/TE (depth chart included), small roles too
  const allTd = state.tab === 'td' && state.game !== 'all';
  const sm = document.getElementById('small'); sm.disabled = allTd; sm.parentElement.title = allTd ? 'Picking a game shows every player' : '';
  const base = src.filter((p) => picked(p.game)
    && (state.pos === 'all' || (state.tab === 'ms' ? p.market : p.pos) === state.pos)
    && (!state.small || allTd || p.cat || (state.tab === 'td' ? p.opps >= 3 : p.regular))
    && (!q || p.name.toLowerCase().includes(q) || p.team.toLowerCase() === q || p.opp.toLowerCase() === q));
  return { base, list: base.filter((p) => state.cat === 'all' || p.cat === state.cat).sort(SORTS[state.sort] || SORTS.ev) };
}
function who(p) {
  const w = el('div', 'who');
  const dc = p.depth == null ? '' : ` · ${p.pos}${p.depth} on depth chart${p.depthPrev != null && p.depthPrev !== p.depth ? ` (was ${p.pos}${p.depthPrev})` : ''}`;
  w.append(el('span', 'n', p.name), el('span', 's', `${p.pos} · ${p.team} vs ${p.opp}${dc}${p.missed ? ` · missed last ${p.missed}` : ''}`));
  if (p.cat) { const pill = el('span', `pill ${PILL[p.cat]}`, p.cat); pill.style.alignSelf = 'flex-start'; pill.style.marginTop = '3px'; w.append(pill); }
  return w;
}
function rowShell(p, parts, detailFn) {
  const frag = document.createDocumentFragment();
  const r = el('button', 'row'); r.type = 'button'; r.setAttribute('aria-expanded', state.open === p.id);
  r.append(...parts);
  r.onclick = () => { state.open = state.open === p.id ? null : p.id; render(); };
  frag.append(r);
  if (state.open === p.id) frag.append(detailFn(p));
  return frag;
}
function stats(pairs) {
  const st = el('div', 'stats');
  for (const [v, k] of pairs) { const x = el('div', 'stat'); x.append(el('b', null, v), el('span', null, k)); st.append(x); }
  return st;
}
// ---- touchdowns ----
function tdRow(p) {
  const m = el('div', 'meter'); const tr = el('div', 'track'); const f = el('div', 'fill'); f.style.width = Math.min(100, p.model) + '%'; tr.append(f);
  if (p.book != null) { const t = el('div', 'tick'); t.style.left = `calc(${Math.min(100, p.book)}% - 1px)`; tr.append(t); }
  const l = el('div', 'l'); const lm = el('span'); lm.append(el('b', null, p.model.toFixed(0) + '%'), document.createTextNode(' model'));
  l.append(lm, el('span', null, p.book == null ? 'no line' : `books ${p.book.toFixed(0)}%`)); m.append(tr, l);
  const pr = el('div', 'price'); pr.append(el('span', 'o', fmtOdds(p.best)));
  const small = p.opps < 3;
  pr.append(el('span', 'e ' + (p.ev == null || small ? 'dim' : p.ev >= 0 ? 'pos' : 'neg'), p.ev == null ? '' : small ? 'small role' : `EV ${p.ev > 0 ? '+' : ''}${p.ev.toFixed(0)}%`));
  return rowShell(p, [who(p), m, pr], tdDetail);
}
// ---- season game log (opens from any player) ----
const LOGS = D.logs || {};
// his own games (Thomas, 2026-11-29: "realistic probability"): how often a line would have hit in his played games this
// season, next to the board's chance. Display only: on 12,000+ graded 2026 props (weeks 10-12) and 688 DK lines from 2025,
// mixing this rate into the chance made it less accurate, and legs the board rated well above his rate still hit as often
// as the board said, so it does not change chances or suggestions.
function hisGames(pid, kind, line, over) {
  const L = LOGS[pid]; if (!L || line == null) return null;
  const P = (r) => (L.p ? L.p[L.g.indexOf(r)] : null);
  if (kind === 'pass' && !L.p) return null;
  const v = kind === 'pass' ? (r) => P(r)[2] : kind === 'rush' ? (r) => r[4] : kind === 'recs' ? (r) => r[6] : (r) => r[7];
  const rows = L.g.filter((r) => r[3] != null); if (!rows.length) return null;
  const h = rows.filter((r) => (over ? v(r) > line : v(r) < line)).length;
  return { h, n: rows.length, avg: rows.reduce((a, r) => a + v(r), 0) / rows.length };
}
const hisTxt = (x) => (x ? `his games ${x.h}/${x.n}` : '');
// his season by game for one stat, oldest first (null = did not play), for the row strips and the player card
function statVals(pid, kind) {
  const L = LOGS[pid]; if (!L || (kind === 'pass' && !L.p)) return null;
  return L.g.map((r, i) => (r[3] == null ? null : kind === 'pass' ? L.p[i][2] : kind === 'rush' ? r[4] : kind === 'recs' ? r[6] : r[7]));
}
// board-row strip (Thomas, 2026-12-04): last 8 games against the line, L5 and season hit counts; replaces "his games x/y"
function rowStrip(pid, kind, line, side) {
  const v = window.GGP && statVals(pid, kind);
  return v ? GGP.strip(v, line, side) : null;
}
function logButton(pid, ctx) {
  if (!LOGS[pid]) return null;
  const b = el('button', 'logbtn', 'Season game log'); b.type = 'button';
  b.onclick = (e) => { e.stopPropagation(); showLog(pid, ctx); }; return b;
}
function movePanel(L) {
  const m = L.move; const box = el('div', 'move ' + (m.verdict === 'benefits' ? 'up' : m.verdict === 'falls' ? 'down' : 'flat'));
  const posName = { WR: 'receivers', TE: 'tight ends', RB: 'running backs' }[m.pos] || m.pos;
  const pc = (o, n) => (o > 0 ? `${n >= o ? '+' : ''}${Math.round((n / o - 1) * 100)}%` : '');
  box.append(el('b', null, `New team: ${m.frm} → ${m.to} (${m.season} week ${m.week})`));
  const main = m.pos === 'RB' ? `${m.ctx.carries[1] + m.ctx.targets[1] > 0 ? (m.ctx.carries[1] + m.ctx.targets[1]).toFixed(1) : '0'} carries + targets a game to ${posName} vs ${(m.ctx.carries[0] + m.ctx.targets[0]).toFixed(1)} in ${m.frm}`
    : `${m.ctx.targets[1].toFixed(1)} targets a game to ${posName} vs ${m.ctx.targets[0].toFixed(1)} in ${m.frm}`;
  box.append(el('span', null, `Scheme fit: ${m.verdict === 'benefits' ? 'the new offense feeds his position more' : m.verdict === 'falls' ? 'the new offense feeds his position less' : 'the new offense uses his position about the same'} (${main}, ${m.chg >= 0 ? '+' : ''}${Math.round(m.chg * 100)}%).`));
  const k = m.pos === 'RB' ? 'carries' : 'targets'; const yk = m.pos === 'RB' ? 'rush_yds' : 'rec_yds';
  const own = (m.his[k][0] > 0 ? m.his[k][1] / m.his[k][0] - 1 : 0);
  box.append(el('span', null, `His own ${k}: ${m.his[k][0]} a game in his last ${m.n_old} with ${m.frm} → ${m.his[k][1]} in ${m.n_new} with ${m.to} (${m.his[yk][0]} → ${m.his[yk][1]} ${m.pos === 'RB' ? 'rush' : 'rec'} yds).`));
  if (Math.abs(own - m.chg) > 0.3) box.append(el('span', 'dim', own > m.chg ? 'He is getting far more than the offense change explains, so his role in it has grown. The model still counts his old games, so it may underrate him.' : 'He is getting far less than the offense change explains, so his role in it has shrunk. The model still counts his old games, so it may overrate him.'));
  return box;
}
// Swap a leg (Thomas, 2026-11-25): "⇄ Swap" on a player leg in the slip lists every line the board has for that player in that
// game (main Over/Under both sides, alt rungs, TD) and puts the one tapped in that leg's place, keeping the rest of the slip
const SWAP_MKT = { Recs: 'Receptions', Rec: 'Receiving yards', Rush: 'Rushing yards', Pass: 'Passing yards' };
const swapMkt = (l) => (l.kind === 'TD' ? 'Anytime TD' : SWAP_MKT[String(l.key).split('-').pop()] || l.kind);
const swapNum = (l) => { const x = parseFloat(String(l.label).replace(/^[^\d.]+/, '')); return isFinite(x) ? x : 0; };
function showSwap(l0) {
  const prev = document.activeElement, inSlip = new Set(slip);
  const ov = el('div', 'overlay'); const pn = el('div', 'logpanel'); pn.setAttribute('role', 'dialog'); pn.setAttribute('aria-modal', 'true'); pn.setAttribute('aria-label', `Swap ${legName(l0)}`);
  const close = () => { ov.remove(); document.removeEventListener('keydown', esc); if (prev && prev.isConnected) prev.focus(); };
  const esc = (e) => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', esc); ov.onclick = (e) => { if (e.target === ov) close(); };
  const hd = el('div', 'loghead'); const t = el('div');
  t.append(el('h2', null, l0.who), el('span', 'dim', `Swap ${l0.label} for another of his lines in ${l0.game}. Prices at ${BOOK}; the rest of the slip stays.`));
  const x = el('button', 'x', '×'); x.type = 'button'; x.setAttribute('aria-label', 'Close'); x.onclick = close; hd.append(t, x); pn.append(hd);
  const all = LEGS.filter((a) => a.pid === l0.pid && a.game === l0.game && a.kind !== 'Game' && (a.id === l0.id || !inSlip.has(a.id)));
  const groups = {};
  for (const a of all) (groups[swapMkt(a)] = groups[swapMkt(a)] || []).push(a);
  const order = Object.keys(groups).sort((a, b) => (a === swapMkt(l0) ? -1 : b === swapMkt(l0) ? 1 : a.localeCompare(b)));
  const body = el('div', 'swapl');
  for (const g of order) {
    body.append(el('h3', 'swaph', g));
    // main lines first (Over then Under at each number), then alt rungs from likeliest down
    const ls = groups[g].sort((a, b) => (!!a.alt - !!b.alt) || (a.alt ? b.p - a.p : swapNum(a) - swapNum(b) || (a.sl === 'Over' ? -1 : 1)));
    for (const a of ls) {
      const cur = a.id === l0.id, at = atBook(a);
      const r = el('button', 'swaprow' + (cur ? ' on' : '')); r.type = 'button'; r.disabled = cur;
      const nm = el('span'); nm.append(el('b', null, a.label + (a.alt ? ' · alt' : '')));
      const sub = [at ? `${BOOK} ${fmtOdds(a.offers[BOOK])}` : `Not at ${BOOK}: ${PBOOKS.filter((b) => a.offers[b] != null).map((b) => `${ABBR[b]} ${fmtOdds(a.offers[b])}`).join(' · ')}`];
      if (a.season) sub.push(`hit ${a.season} games`);
      if (cur) sub.push('in your slip now');
      nm.append(el('small', null, sub.join(' · ')));
      if (a.flag) { const f = el('small', null, '⚠ ' + a.flag); f.style.color = 'var(--gold)'; nm.append(f); }
      r.append(nm, el('span', 'num ' + (a.ev >= 0 ? 'pos' : 'neg'), `${pct(a.p)} · ${pts(a.edge)}`));
      if (!cur) r.onclick = () => { slip = slip.map((i) => (i === l0.id ? a.id : i)); SS.idx = -1; PS.price = ''; saveSlip(); close(); renderParlay(); };
      body.append(r);
    }
  }
  if (all.length < 2) body.append(el('p', 'dim', `The board has no other lines for ${l0.who} in this game yet.`));
  body.append(el('p', 'dim swapnote', 'Chance · points better (+) or worse (−) than the book\'s price. Hit = how often that line would have hit in his games this season.'));
  pn.append(body); ov.append(pn); document.body.append(ov); x.focus();
}
// "Ask why" (Thomas, 2026-11-25): what the AI gets for a leg or slip = the numbers this page shows (board/site/ask.js, worker/ask.js)
const r3 = (x) => (x == null ? null : Math.round(x * 1000) / 1000);
function askLegInfo(l, filled) {
  const o = { leg: legName(l), game: l.game, market: l.kind, side: l.sl, alt: !!l.alt, chance: r3(l.p), model_alone: r3(l.model), book_chance: r3(l.book_p),
    edge_pts: l.edge == null ? null : Math.round(l.edge * 1000) / 10, ev_pct: l.ev == null ? null : Math.round(l.ev * 100),
    price: l.offers[BOOK] != null ? `${BOOK} ${fmtOdds(l.offers[BOOK])}` : `not at ${BOOK}`,
    other_books: PBOOKS.filter((b) => b !== BOOK && l.offers[b] != null).map((b) => `${b} ${fmtOdds(l.offers[b])}`).join(', ') };
  if (l.flag) o.flag = l.flag;
  if (l.season) o.season_hits = l.season;
  if (filled) o.filled = filled;
  if (SWAP_OF[l.id]) o.safer_alt_for = `${SWAP_OF[l.id].label} (${pct(SWAP_OF[l.id].p)})`;
  if (l.edited) o.user_edited_line = true;
  const L = l.pid && LOGS[l.pid], c = logCtx(l);
  if (L && c) {
    const P = (r) => (L.p ? L.p[L.g.indexOf(r)] : null);
    const v = c.kind === 'td' ? (r) => r[8] : c.kind === 'pass' ? (r) => (P(r) || [])[2] : c.kind === 'rush' ? (r) => r[4] : c.kind === 'recs' ? (r) => r[6] : (r) => r[7];
    o.player = `${L.name}, ${L.pos}, ${L.team}`;
    o.recent_games = L.g.slice(-6).map((r) => `wk${r[0]} ${r[2] ? 'vs' : '@'} ${r[1]}: ${r[3] == null ? 'did not play' : `${v(r)} ${c.kind === 'td' ? 'TD' : { pass: 'pass yds', rush: 'rush yds', recs: 'rec', rec: 'rec yds' }[c.kind]}${c.kind === 'pass' ? '' : `, ${r[5]} tgt, ${r[3]} car`}`}`);
  }
  return o;
}
function askSlipCtx(SG, ids, filledIds, focus) {
  const m = parlayMath(ids);
  const ctx = { book: BOOK, mode: MODE_NAME[PS.mode], slip_from: SS.idx >= 0 ? `suggestion ${SS.idx + 1} of ${SG.slips.length}` : 'built or edited by the user',
    legs_asked: SG.size, best_size: SG.best, scope: scopeName(), slip_chance: r3(m.p), multiplied_chance: r3(m.pInd), book_odds: fmtOdds(amer(m.dBook)),
    legs: m.ls.map((l) => askLegInfo(l, filledIds.has(l.id) ? (l.alt ? 'alt line added to fill the slip' : 'next-best leg, below the usual bar') : '')) };
  if (focus) ctx.asking_about = legName(focus);
  return ctx;
}
// Player card (board/site/player.js, Thomas 2026-12-04): bars by game against a line he can change, tonight's board lines,
// game log and spray chart. The old panel below stays as the fallback if player.js did not load.
const CARD_MK = {   // [key, label, unit, step, value of a played row]; QBs use L.p (completions, attempts, pass yds, pass TDs, INTs)
  qb: [['pass', 'Pass yds', 'pass yds', 5, (r, P) => P[2]], ['comp', 'Completions', 'completions', 1, (r, P) => P[0]], ['att', 'Attempts', 'attempts', 1, (r, P) => P[1]],
    ['ptd', 'Pass TDs', 'pass TDs', 1, (r, P) => P[3]], ['rush', 'Rush yds', 'rush yds', 5, (r) => r[4]]],
  sk: [['rec', 'Rec yds', 'rec yds', 5, (r) => r[7]], ['recs', 'Receptions', 'receptions', 1, (r) => r[6]], ['tgt', 'Targets', 'targets', 1, (r) => r[5]],
    ['rush', 'Rush yds', 'rush yds', 5, (r) => r[4]], ['car', 'Carries', 'carries', 1, (r) => r[3]], ['td', 'TDs', 'TDs', 1, (r) => r[8]]],
};
function cardLines(pid, key) {
  const out = [];
  for (const l of LEGS) {
    if (l.pid !== pid || l.kind === 'Game') continue;
    const c = logCtx(l); if (!c || c.kind !== key) continue;
    out.push({ line: c.kind === 'td' ? 0.5 : c.line, side: c.kind === 'td' ? 'Over' : c.side, p: l.p, price: l.offers[BOOK] ?? null, alt: !!l.alt && c.kind !== 'td' });
  }
  return out.sort((a, b) => (a.alt - b.alt) || a.line - b.line || (a.side === 'Over' ? -1 : 1));
}
function nflCard(pid, ctx) {
  const L = LOGS[pid], qb = !!L.p, P = (i) => (L.p ? L.p[i] : null);
  const ord = L.g.map((r, i) => [r, P(i)]);
  const run = (fn) => ord.reduce((a, [r, p]) => a + (r[3] == null ? 0 : fn(r, p) || 0), 0);
  const keep = ([k, , , , fn]) => (ctx && ctx.kind === k) || ['rec', 'recs', 'pass', 'td'].includes(k)
    || (k === 'rush' ? run(fn) >= (L.pos === 'WR' || L.pos === 'TE' ? 20 : 1) : k === 'car' ? L.pos === 'RB' && run(fn) > 0 : run(fn) > 0);
  let mkts = CARD_MK[qb ? 'qb' : 'sk'].filter(keep)
    .map(([key, label, unit, step, fn]) => ({ key, label, unit, step, games: ord.map(([r, p]) => ({ lbl: r[1], key: r[0], v: r[3] == null ? null : fn(r, p) })) }));
  if (L.pos === 'RB') mkts = mkts.sort((a, b) => ['rush', 'car', 'recs', 'rec', 'tgt', 'td'].indexOf(a.key) - ['rush', 'car', 'recs', 'rec', 'tgt', 'td'].indexOf(b.key));
  const cur = ctx && ctx.kind ? ctx.kind : (cardLines(pid, mkts[0].key).length ? mkts[0].key : (mkts.find((m) => cardLines(pid, m.key).length) || mkts[0]).key);
  const leg = LEGS.find((l) => l.pid === pid), split = L.move ? L.g.findIndex((r) => r[0] >= L.move.week) : null;
  const cols = qb ? [['Wk'], ['Opp'], ['C/Att', 'comp'], ['Pass yds', 'pass'], ['TD', 'ptd'], ['Int'], ['Rush yds', 'rush']]
    : [['Wk'], ['Opp'], ['Car', 'car'], ['Rush yds', 'rush'], ['Tgt', 'tgt'], ['Rec', 'recs'], ['Rec yds', 'rec'], ['TD', 'td']];
  const rows = ord.slice().reverse().map(([r, p]) => {
    const a = [String(r[0]), `${r[2] ? '@' : 'vs'} ${r[1]}`];
    if (r[3] == null) { a.dnp = 'Did not play'; return a; }
    return a.concat(qb ? [`${p[0]}/${p[1]}`, p[2], p[3], p[4], r[4]] : [r[3], r[4], r[5], r[6], r[7], r[8]]);
  });
  GGP.open({
    sport: 'nfl', name: L.name, team: L.team, pos: L.pos, sub: `${L.pos} · ${leg ? leg.game : L.team} · ${D.season} season`,
    extra: [L.move ? movePanel(L) : null], markets: mkts, cur, line: ctx && ctx.kind === 'td' ? 0.5 : ctx ? ctx.line : null, side: ctx && ctx.side,
    lines: (k) => cardLines(pid, k), book: BOOK, table: { cols, rows }, allLbl: 'Season',
    split: split > 0 ? split : null, splitLbl: L.move ? `with ${L.move.to}` : '', spray: { id: pid, team: L.team },
    season: Number(D.season), keyLbl: (k) => `Wk ${k}`,   // the "Vs" view flags coverage data from an older season
    opp: (() => { const g = leg ? leg.game : Object.keys(D.starts || {}).find((k) => k.split(' @ ').includes(L.team)); return g ? g.split(' @ ').find((t) => t !== L.team) || null : null; })(),   // the spray tab's "Vs <opponent>" defense view
    foot: `Bars: green = that game would have hit the chosen side. ${qb ? 'Passing from nflverse weekly stats (gross passing yards, what props grade on). ' : ''}Board chance is what the page uses; his own hit rate is for judgment only, since in testing it was a worse guide (a handful of games swings a lot).`,
  });
}
function showLog(pid, ctx) {
  if (window.GGP && LOGS[pid]) return nflCard(pid, ctx);
  const L = LOGS[pid]; const prev = document.activeElement;
  const ov = el('div', 'overlay'); const pn = el('div', 'logpanel'); pn.setAttribute('role', 'dialog'); pn.setAttribute('aria-modal', 'true'); pn.setAttribute('aria-label', `${L.name} game log`);
  const close = () => { ov.remove(); document.removeEventListener('keydown', esc); if (prev) prev.focus(); };
  const esc = (e) => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', esc); ov.onclick = (e) => { if (e.target === ov) close(); };
  const hd = el('div', 'loghead'); const t = el('div'); t.append(el('h2', null, L.name), el('span', 'dim', `${L.pos} · ${L.team} · ${D.season} regular season`));
  const x = el('button', 'x', '×'); x.type = 'button'; x.setAttribute('aria-label', 'Close'); x.onclick = close; hd.append(t, x); pn.append(hd);
  if (L.move) pn.append(movePanel(L));
  const played = L.g.filter((r) => r[3] != null); const n = played.length || 1;
  const sum = (i) => played.reduce((a, r) => a + r[i], 0);
  // QBs (L.p: completions, attempts, pass yds, pass TDs, INTs per game) show passing first (Thomas, 2026-11-19)
  const qb = !!L.p; const P = (r) => L.p[L.g.indexOf(r)];
  const psum = (j) => played.reduce((a, r) => a + P(r)[j], 0);
  const gp = `games played${L.g.length > played.length ? ` (${L.g.length - played.length} missed)` : ''}`;
  const st = stats(qb ? [[String(played.length), gp], [`${(psum(0) / n).toFixed(0)}/${(psum(1) / n).toFixed(0)}`, 'completions / attempts a game'], [(psum(2) / n).toFixed(0), 'pass yds a game'],
    [String(psum(3)), `pass TDs (${(psum(3) / n).toFixed(1)} a game)`], [String(psum(4)), 'interceptions'], [(sum(4) / n).toFixed(0), 'rush yds a game']]
    : [[String(played.length), gp], [(sum(3) / n).toFixed(1), 'carries a game'], [(sum(4) / n).toFixed(0), 'rush yds a game'],
    [(sum(5) / n).toFixed(1), 'targets a game'], [(sum(7) / n).toFixed(0), 'rec yds a game'], [String(sum(8)), `TDs (${(sum(8) / n).toFixed(2)} a game)`]]);
  st.classList.add('pad'); pn.append(st);
  // columns: [header, class, value of a played row]
  const cols = qb ? [['C/Att', 'num', (r) => `${P(r)[0]}/${P(r)[1]}`], ['Pass yds', 'num', (r) => P(r)[2], 'pass'], ['Pass TD', 'num', (r) => P(r)[3]], ['Int', 'num', (r) => P(r)[4]],
    ['Rush yds', 'num', (r) => r[4], 'rush']]
    : [['Car', 'num', (r) => r[3]], ['Rush yds', 'num', (r) => r[4], 'rush'], ['Tgt', 'num', (r) => r[5]], ['Rec', 'num', (r) => r[6], 'recs'], ['Rec yds', 'num', (r) => r[7], 'rec'], ['TD', 'num', (r) => r[8]]];
  // how this bet would have done in each game this season
  let hitFn = null; let hitLabel = ''; let hitCol = null;
  const UNIT = { rush: 'rushing yds', recs: 'receptions', rec: 'receiving yds', pass: 'passing yds' };
  if (ctx && ctx.kind === 'td') { hitFn = (r) => r[8] > 0; hitLabel = 'Scored'; }
  else if (ctx && ctx.line != null) {
    const v = ctx.kind === 'pass' ? (r) => P(r)[2] : ctx.kind === 'rush' ? (r) => r[4] : ctx.kind === 'recs' ? (r) => r[6] : (r) => r[7];
    const ok = ctx.kind !== 'pass' || qb; const over = ctx.side !== 'Under'; hitCol = cols.find((c) => c[3] === ctx.kind) || null;
    if (ok) { hitFn = (r) => (over ? v(r) > ctx.line : v(r) < ctx.line); hitLabel = `${over ? 'Over' : 'Under'} ${ctx.line}`; }
  }
  if (hitFn) {
    const h = played.filter(hitFn).length;
    pn.append(el('p', 'loghit', `${ctx.kind === 'td' ? 'Scored a TD' : `${hitLabel} ${UNIT[ctx.kind] || 'receiving yds'} hit`} in ${h} of ${played.length} games this season (${played.length ? Math.round(100 * h / played.length) : 0}%).`));
  }
  const wrap = el('div', 'tablewrap'); const tb = el('table', 'res');
  const th = el('thead'); const hr = el('tr');
  for (const [tx, c] of [['Wk'], ['Opp']].concat(cols).concat(hitFn ? [[hitLabel]] : [])) hr.append(el('th', c || null, tx));
  th.append(hr); tb.append(th); const tbody = el('tbody');
  for (const r of L.g) {
    const tr = el('tr'); tr.append(el('td', null, String(r[0])), el('td', null, `${r[2] ? '@' : 'vs'} ${r[1]}`));
    if (r[3] == null) { const td = el('td', 'dim', 'Did not play'); td.colSpan = cols.length + (hitFn ? 1 : 0); tr.append(td); }
    else {
      // the stat the line is on: green when the game supports the bet's side (Under: below the line), red otherwise (Thomas, 2026-11-17)
      for (const c of cols) tr.append(el('td', 'num' + (c === hitCol && hitFn ? (hitFn(r) ? ' pos' : ' neg') : ''), String(c[2](r))));
      if (hitFn) { const ok = hitFn(r); tr.append(el('td', ok ? 'pos' : 'neg', ok ? 'Hit' : 'Miss')); }
    }
    tbody.append(tr);
  }
  tb.append(tbody); wrap.append(tb); pn.append(wrap);
  pn.append(el('p', 'note logfoot', `${L.move ? 'Scheme fit compares how many targets and carries each offense has given his position lately (recency-weighted, nudged toward league average). As a model input it did not improve 2024-25 backtests, so it is shown for judgment only. ' : ''}${qb ? 'From nflverse weekly stats (gross passing yards, the stat passing props grade on).' : 'From play-by-play data.'} Past games show his range, not a forecast: role changes, injuries and the opponent matter, and the model weighs his recent games more.`));
  ov.append(pn); document.body.append(ov); x.focus();
}
function tdDetail(p) {
  const d = el('div', 'detail');
  const a = el('div'); a.append(el('h3', null, 'Recent usage'), stats([[p.carries.toFixed(1), 'carries a game'], [p.targets.toFixed(1), 'targets a game'], [p.tdpg.toFixed(2), 'TDs a game'],
    [p.gl + '%', 'goal-line share'], [p.rz + '%', 'red-zone share'], [p.room + '%', 'share at his position']]));
  const b = el('div'); b.append(el('h3', null, 'Why'), el('p', 'why', p.why));
  const ctx = el('p', 'note', `${p.opp} allows ${Math.abs(p.deftd).toFixed(2)} ${p.deftd >= 0 ? 'more' : 'fewer'} TDs a game than average to ${p.pos}s. Last game he had ${p.last}% of his team's touches.`);
  ctx.style.marginTop = '8px'; b.append(ctx);
  const c = el('div'); c.append(el('h3', null, 'Prices by book'));
  const bk = el('div', 'books');
  if (!p.books.length) bk.append(el('span', 'dim', 'No book is offering this player yet.'));
  p.books.forEach((x, i) => { const r = el('div', i === 0 ? 'best' : null); r.append(el('span', null, x.b), el('span', null, fmtOdds(x.p))); bk.append(r); });
  c.append(bk);
  { const L = LEG['t-' + p.id]; if (L) { const e = el('div', 'lerow'); e.append(LineEdit.btn(L, true)); const t = LineEdit.tag(L); if (t) e.append(t); c.append(e); } }
  if (p.books.length) {
    const fair = p.model / 100; const need = fair >= .5 ? -Math.round(100 * fair / (1 - fair)) : Math.round(100 * (1 - fair) / fair);
    const t = el('p', 'note', `The model's fair price is ${fmtOdds(need)}. Any price longer than that is value if the model is right.`); t.style.marginTop = '8px'; c.append(t);
  }
  const lb = logButton(p.id, { kind: 'td' }); if (lb) a.append(lb);
  d.append(a, b, c); return d;
}
// ---- yards ----
function ydRow(p) {
  const m = el('div', 'meter'); const tr = el('div', 'track');
  const max = Math.max(p.q75, p.line, p.projection) * 1.15; const x = (v) => Math.max(0, Math.min(100, (v / max) * 100));
  const rg = el('div', 'range'); rg.style.left = x(p.q25) + '%'; rg.style.width = (x(p.q75) - x(p.q25)) + '%';
  const mk = el('div', 'mark'); mk.style.left = `calc(${x(p.median)}% - 1.5px)`;
  const ln = el('div', 'line'); ln.style.left = `calc(${x(p.line)}% - 1px)`;
  tr.append(rg, mk, ln);
  const dp = p.market === 'recs' ? 1 : 0;
  const l = el('div', 'l'); const lm = el('span'); lm.append(el('b', null, p.median.toFixed(dp)), document.createTextNode(` median · ${p.projection.toFixed(dp)} avg`));
  l.append(lm, el('span', null, `line ${p.line}`)); m.append(tr, l);
  const pr = el('div', 'price'); const s = p.sides[p.lean];
  const sp = rowStrip(p.pid, p.market, s.line, p.lean); if (sp) m.append(sp);
  const sd = el('span', 'side ' + p.lean.toLowerCase(), `${p.lean} ${s.line}`);
  pr.append(sd, el('span', 'e', `${fmtOdds(s.price)} · ${pct(s.p)}`),
    el('span', 'e ' + (s.ev >= 0 ? 'pos' : 'neg'), `EV ${s.ev > 0 ? '+' : ''}${(s.ev * 100).toFixed(0)}%`));
  if (!sp) { const hg = hisGames(p.pid, p.market, s.line, p.lean === 'Over'); if (hg) pr.append(el('span', 'e dim hisg', hisTxt(hg))); }
  if (s.ai != null && window.GGAI) { const t = GGAI.tag(s.ai, s.p); if (t) pr.append(t); }   // AI read, shadow mode
  if (p.edited) pr.append(el('span', 'le-tag', '✎ your line'));
  return rowShell(p, [who(p), m, pr], ydDetail);
}
function ydDetail(p) {
  const d = el('div', 'detail'); const rush = p.market === 'rush', pass = p.market === 'pass', recs = p.market === 'recs';
  const dp = recs ? 1 : 0;
  const a = el('div'); a.append(el('h3', null, 'Recent form'), stats([[p.recent.toFixed(dp), recs ? 'catches a game' : `${rush ? 'rushing' : pass ? 'passing' : 'receiving'} yds a game`],
    [(rush || pass ? p.carries : p.targets).toFixed(1), rush ? 'carries a game' : pass ? 'attempts a game' : 'targets a game'], [`${p.q25.toFixed(dp)}–${p.q75.toFixed(dp)}`, 'likely range'],
    [p.imp.toFixed(1), 'team expected pts'], [(p.margin > 0 ? '+' : '') + p.margin.toFixed(1), 'expected margin'], [(p.defyds > 0 ? '+' : '') + p.defyds.toFixed(recs ? 1 : 0), `${recs ? 'catches' : 'yds'} vs avg allowed to ${p.pos}s`]]));
  const b = el('div'); b.append(el('h3', null, 'Chances'));
  const ch = el('div', 'books');
  for (const side of ['Over', 'Under']) {
    const s = p.sides[side]; if (!s) continue;
    const r = el('div', side === p.lean ? 'best' : null);
    const hg = hisGames(p.pid, p.market, s.line, side === 'Over');
    r.append(el('span', null, `${side} ${s.line} (${s.book})`), el('span', null, `model ${pct(s.model)} · books ${pct(s.mkt)} · used ${pct(s.p)}${s.ai != null ? ` · AI ${pct(s.ai)}` : ''}${hg ? ` · his games ${hg.h}/${hg.n} (${Math.round(100 * hg.h / hg.n)}%)` : ''}`));
    ch.append(r);
    const L = s.leg && LEG[s.leg];
    if (L) { const e = el('div', 'lerow'); e.append(LineEdit.btn(L, true)); const t = LineEdit.tag(L); if (t) e.append(t); ch.append(e); }
  }
  b.append(ch);
  { const hg = hisGames(p.pid, p.market, p.line, true); if (hg) { const n = el('p', 'note', `His games = how often that side would have hit in the ${hg.n} games he played this season (average ${hg.avg.toFixed(recs ? 1 : 0)}). It is shown for judgment only: in testing it was a worse guide than the chance used, because a handful of games swings a lot.`); n.style.marginTop = '8px'; b.append(n); } }
  if (p.note) { const n = el('p', 'note', p.note); n.style.marginTop = '8px'; b.append(n); }
  if (window.GGAI) { const n = GGAI.note(p.ai ? `${p.ai} (testing: the AI chance is shown, the chance used is unchanged)` : '', (D.aiNotes || {})[p.game]); if (n) b.append(n); }
  const wx = (D.weather || {})[p.game];
  if (wx && wx.note) { const n = el('p', 'note', `Weather (${wx.desc}): projection adjusted for ${wx.note.split(', ').filter((x) => x.startsWith({ rush: 'rush', rec: 'rec', recs: 'catches', pass: 'pass' }[p.market])).join(', ') || 'none for this stat'}.`); n.style.marginTop = '8px'; b.append(n); }
  const c = el('div'); c.append(el('h3', null, 'Lines by book'));
  const bk = el('div', 'books');
  for (const x of p.books) {
    const r = el('div'); r.append(el('span', null, x.b), el('span', null, `${x.o ? `O ${x.o.pt} ${fmtOdds(x.o.pr)}` : ''}${x.o && x.u ? '  ·  ' : ''}${x.u ? `U ${x.u.pt} ${fmtOdds(x.u.pr)}` : ''}`));
    bk.append(r);
  }
  c.append(bk);
  const lb = logButton(p.pid, { kind: p.market, line: p.line, side: p.lean }); if (lb) a.append(lb);
  d.append(a, b, c); return d;
}
// ---- milestones ----
const mlabel = (p, x) => `${x.m}+ ${p.market === 'rush' ? 'rush' : p.market === 'recs' ? 'catches' : p.market === 'pass' ? 'pass' : 'rec'}`;
function chip(x, hot) {
  const c = el('span', 'step' + (hot ? ' hot' : '')); c.style.setProperty('--a', Math.round(12 + x.p * 70) + '%');
  c.append(el('b', null, `${x.m}+`), document.createTextNode(' ' + pct(x.p))); return c;
}
function msRow(p) {
  const lad = el('div', 'ladder');
  let pts = p.steps.filter((x) => x.p >= 0.08 && x.p <= 0.97);
  if (pts.length > 7) { const k = (pts.length - 1) / 6; pts = [...new Set([0, 1, 2, 3, 4, 5, 6].map((i) => Math.round(i * k)))].map((i) => pts[i]); }
  if (!pts.includes(p.head)) pts = [...pts, p.head].sort((a, b) => a.m - b.m);
  pts.forEach((x) => lad.append(chip(x, x === p.head)));
  const m = el('div', 'meter'); m.append(lad, el('div', 'l', `median ${p.market === 'recs' ? p.median.toFixed(1) + ' catches' : p.median.toFixed(0) + ' yds'}${p.line != null ? ` · main line ${p.line}` : ''}`));
  const pr = el('div', 'price'); const h = p.head;
  pr.append(el('span', 'side over', mlabel(p, h)), el('span', 'e', `${fmtOdds(h.price)} · ${pct(h.p)}`),
    el('span', 'e ' + (h.ev >= 0 ? 'pos' : 'neg'), `EV ${h.ev > 0 ? '+' : ''}${(h.ev * 100).toFixed(0)}%`));
  const sp = rowStrip(p.pid, p.market, h.m - 0.5, 'Over'); if (sp) m.append(sp);
  else { const hg = hisGames(p.pid, p.market, h.m - 0.5, true); if (hg) pr.append(el('span', 'e dim hisg', hisTxt(hg))); }
  return rowShell(p, [who(p), m, pr], msDetail);
}
function msDetail(p) {
  const d = el('div', 'detail one');
  const wrap = el('div', 'tablewrap'); const tb = el('table', 'res');
  const th = el('thead'); const hr = el('tr');
  for (const [t, c] of [['Milestone'], ['Chance', 'num'], ['His games', 'num'], ['Model', 'num opt'], ['Books', 'num opt'], ['Fair price', 'num opt'], ['Best price', 'num'], ['Book', 'opt'], ['EV', 'num'], ['']]) hr.append(el('th', c || null, t));
  th.append(hr); tb.append(th);
  const tbody = el('tbody');
  for (const x of p.steps) {
    const tr = el('tr', x === p.head ? 'hl' : null);
    const fair = x.p >= .5 ? -Math.round(100 * x.p / (1 - x.p)) : Math.round(100 * (1 - x.p) / x.p);
    const hg = hisGames(p.pid, p.market, x.m - 0.5, true);
    const cells = [[mlabel(p, x)], [pct(x.p), 'num'], [hg ? `${hg.h}/${hg.n}` : '–', 'num dim'], [pct(x.model), 'num dim opt'], [pct(x.book), 'num dim opt'], [fmtOdds(fair), 'num dim opt'], [fmtOdds(x.price), 'num'], [`${x.bk}${x.n > 1 ? ` +${x.n - 1}` : ''}`, 'dim opt'],
      [`${x.ev > 0 ? '+' : ''}${(x.ev * 100).toFixed(0)}%`, 'num ' + (x.ev >= 0 ? 'pos' : 'neg')]];
    for (const [v, c] of cells) tr.append(el('td', c || null, v));
    const td = el('td'); if (x.cat) td.append(el('span', `pill ${PILL[x.cat]}`, x.cat)); tr.append(td);
    tbody.append(tr);
  }
  tb.append(tbody); wrap.append(tb);
  const n = el('p', 'note', `Model projects ${p.market === 'recs' ? `${p.projection.toFixed(1)} catches on average and ${p.median.toFixed(1)}` : `${p.projection.toFixed(0)} yards on average and ${p.median.toFixed(0)}`} at the median. "Model" is the ${p.market === 'recs' ? 'receptions' : 'yards'} model alone, "Books" is their chance with the margin removed, and "Chance" is the blend used. "His games" is how many of the games he played this season reached that milestone, for judgment only (in testing it was a worse guide than Chance, since a handful of games swings a lot). Fair price is what the blended chance is worth; a best price longer than it is value. On a phone, Model, Books, Fair price and Book are hidden to fit the screen.${p.risky ? ' Role flag: he missed his last game, moved down the depth chart, or the model and books disagree a lot, so he is kept out of Likely hit and Value.' : ''}`);
  n.style.marginTop = '8px';
  const aiS = p.steps.filter((x) => x.ai != null);
  const lb = logButton(p.pid, { kind: p.market, line: p.head.m - 0.5, side: 'Over' });
  d.append(wrap, n);
  if (aiS.length && window.GGAI) { const yd = YD.find((y) => y.pid === p.pid && y.market === p.market); const an = GGAI.note(`${yd && yd.ai ? yd.ai + ' ' : ''}AI chance: ${aiS.map((x) => `${x.m}+ ${pct(x.ai)}`).join(', ')} (testing, not used).`); if (an) d.append(an); }
  if (lb) d.append(lb); return d;
}
function column(title, sub, list) {
  const c = el('section', 'col'); const h = el('div', 'colhead'); h.append(el('h2', null, title), el('span', null, sub)); c.append(h);
  if (!list.length) c.append(el('div', 'empty', 'No players match these filters. Try All players or turn off Hide small roles.'));
  list.forEach((p) => c.append(state.tab === 'td' ? tdRow(p) : state.tab === 'ms' ? msRow(p) : ydRow(p)));
  return c;
}
function renderTest() {
  const B = D.blind;
  document.getElementById('lede').textContent = `Blind test on week ${B.week}: both models were fit only on games before week ${B.week}, priced the players that week, and were then checked against what happened. Players who didn't play are left out, since books void those bets.`;
  for (const id of ['cats', 'games', 'legend']) document.getElementById(id).replaceChildren();
  document.querySelector('.bar').style.display = 'none';
  const board = document.getElementById('board'); board.replaceChildren(); board.className = 'cols';
  const tiles = el('div', 'tiles');
  for (const r of B.summary) {
    const t = el('div', 'tile');
    t.append(el('span', 'k', `${r.test} · ${r.group}`), el('span', 'big', `${r.right}–${r.wrong}`),
      el('span', 's', `${(r.hit * 100).toFixed(0)}% right · model expected ${r.expected} of ${r.picks}`));
    tiles.append(t);
  }
  board.append(tiles);
  const mk = (title, sub, rows, cells) => {
    const c = el('section', 'col'); const h = el('div', 'colhead'); h.append(el('h2', null, title), el('span', null, sub)); c.append(h);
    const wrap = el('div', 'tablewrap'); const tb = el('table', 'res'); const tbody = el('tbody');
    for (const r of rows) { const tr = el('tr'); for (const [v, cls] of cells(r)) tr.append(el('td', cls || null, v)); tbody.append(tr); }
    tb.append(tbody); wrap.append(tb); c.append(wrap); return c;
  };
  board.append(mk('Touchdowns', 'players given 35%+', B.td, (r) => [[r.name], [`${r.pos} · ${r.team}`, 'dim'], [pct(r.p), 'num'], [r.right ? 'Scored' : 'No TD', r.right ? 'pos' : 'neg']]));
  board.append(mk('Yards leans', 'confident leans (57%+) vs stand-in line', B.yards, (r) => [[r.name], [`${r.market.split(' ')[0]} · ${r.team}`, 'dim'],
    [`${r.lean} ${r.line}`], [`proj ${r.proj.toFixed(0)}`, 'num dim'], [`actual ${r.actual.toFixed(0)}`, 'num'], [r.right ? 'Right' : 'Wrong', r.right ? 'pos' : 'neg']]));
  document.getElementById('foot').textContent = `There are no saved prop lines for week ${B.week}, so touchdowns are graded on whether the player scored, and yards are graded against a stand-in line: his season average before week ${B.week}, rounded to .5. Real books set yards lines a little below the average, because a few big games pull the average up, so the Under results here look better than they would against real lines. Treat this as a check that the chances are sensible. The real test is this week's picks, graded against real lines after the games.`;
}
// ---- model record: picks and suggested parlays, graded at DraftKings once the games are final (nflmodel/record.py) ----
// Parlays tab record (Thomas, 2026-12-19): the window slips, TD parlay and best combo, graded the way the Parlays tab shows them
// (nflmodel/winrec.py): each slip from the last board before its window's first kickoff, 1 unit at Fanatics' prices multiplied.
// live since go-live (Thomas, 2026-12-22), with the rebuilt pre-launch history apart
function renderWinSplit(W, period, label) {
  if (window.GGW && GGW.live) W = GGW.live(W, 'nfl');   // results from Refresh results fill the slips still waiting (Thomas, 2026-12-27)
  const all = W;
  if (period && window.GGW && GGW.forPeriod) W = GGW.forPeriod(W, period);   // only the picked day/week/month (Thomas, 2026-12-27)
  else period = null;
  if (!('rebuilt' in W)) return renderWinRecord(W, period, label ? `${label} · every slip it suggested, graded` : null);
  const day = new Date(W.golive).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'America/New_York' });
  const box = el('div', 'sgwrap');
  if (W.groups.length || W.slips.length) box.append(renderWinRecord(W, period, label ? `${label} · every slip, graded` : `every slip since going live ${day}, graded`));
  else { const sec = el('section', 'col sgrec'), head = el('div', 'colhead'); head.append(el('h2', null, 'Parlays tab'), el('span', null, label || `live since ${day}`)); sec.append(head, el('p', 'sgempty', label ? (GGW.emptyNote ? GGW.emptyNote(all, W, label, day) : `No slips from the live Parlays tab for ${label}.`) : `Nothing graded since the tab went live on ${day} yet. Slips grade after their games finish.`)); box.append(sec); }
  if (W.rebuilt && (!period || W.rebuilt.slips.length)) {
    const d = el('details', 'sgpast'); d.append(el('summary', null, 'Before launch: rebuilt history'));
    if (period && !W.slips.length) d.open = true;   // a week from before launch: show its rebuilt slips right away (Thomas, 2026-12-27)
    d.append(el('p', 'sgnote', 'What the Parlays tab would have shown, rebuilt from the live boards saved before each kickoff (nothing after kickoff was used). Kept apart from the live record above.'));
    d.append(renderWinRecord(W.rebuilt, period)); box.append(d);
  }
  return box;
}
function renderWinRecord(W, period, sub) {
  const sec = el('section', 'col sgrec'), head = el('div', 'colhead');
  head.append(el('h2', null, 'Parlays tab'), el('span', null, sub || 'every slip it suggested, graded'));
  sec.append(head);
  const u = (x) => `${x > 0 ? '+' : ''}${x.toFixed(2)}u`;
  const tot = el('div', 'sgsum');
  for (const n of ['2', '3', '4']) { const t = (W.total || {})[n]; if (!t) continue; const d = el('div'); d.append(el('span', null, `${n}-leg slips`), el('b', null, `${t.won}-${t.bets - t.won}`), el('span', null, `${u(t.units)} · said ${pct(t.said)}`)); tot.append(d); }
  sec.append(tot);
  if (window.GGW && GGW.waiting) { const wt = GGW.waiting(W); if (wt) sec.append(wt); }   // slips not graded yet, by window (Thomas, 2026-12-27)
  if (Object.keys(W.byopt || {}).length > 1) {   // each window and size shows up to 3 options (from 2026-12-20)
    const bo = el('div', 'sgsum'); bo.style.marginTop = '8px';
    for (const [i, t] of Object.entries(W.byopt)) { const d = el('div'); d.append(el('span', null, `Option ${i}`), el('b', null, `${t.won}-${t.bets - t.won}`), el('span', null, `${u(t.units)} · said ${pct(t.said)}`)); bo.append(d); }
    sec.append(bo);
  }
  const tb = el('table', 'sgtab'), hr = el('tr');
  for (const h of ['Slip', 'Legs', 'Record', 'Hit', 'Said', 'Units']) hr.append(el('th', null, h));
  tb.append(hr);
  for (const g of W.groups) {
    const tr = el('tr');
    for (const v of [g.name, String(g.n), `${g.won}-${g.lost}`, pct(g.hit), pct(g.said), u(g.units)]) tr.append(el('td', null, v));
    tr.lastChild.className = g.units >= 0 ? 'pos' : 'neg'; tb.append(tr);
  }
  const wrap = el('div', 'sgtabw'); wrap.append(tb); sec.append(wrap);
  if (window.GGW && GGW.past) sec.append(GGW.past(W, { when: (x) => `${x.week}|${((x.k || []).find((k) => k.startsWith('d:')) || '').slice(2)}`, label: (k) => { const [w, d] = k.split('|'); return d ? `Week ${w} · ${new Date(d + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })}` : `Week ${w}`; }, cap: 60 }));   // shared past-slips list (site/sugwin.js)
  sec.append(el('p', 'sgnote', 'Each slip is graded as the Parlays tab showed it right before its window\'s first kickoff (the touchdown parlay and best combo: before Sunday\'s first game). Every option is graded, 1 unit a slip at Fanatics\' leg prices multiplied; a same-game parlay pays differently in the app.' + (sub ? '' : ' Weeks 12-15 were rebuilt from the boards saved before each kickoff, since the Parlays tab didn\'t exist yet.') + ' "All of Sunday" overlaps the Sunday windows, so the totals above leave it out.'));
  return sec;
}
function renderRecord() {
  const M = recordMenus({ sport: 'nfl', src: D.record, rerender: renderRecord,
    views: [['all', 'Everything'], ['bets', 'Picks'], ['parlays', 'Parlays'], ['chance', 'Chance check'], ['sim', 'Simulation'], ['tests', 'Backtests']],
    dayNote: 'A day shows the games played that day. A parlay counts on the day of its last game.',
    weekNote: 'NFL weeks run Thursday to Monday.' });
  const R = M.rep, wk = (d) => `week ${+d.split('_wk')[1]}`;
  document.getElementById('lede').textContent = (M.period ? `Showing ${M.label}. ` : '') + `How the board's picks and suggested parlays have done, graded at the book's own line and price once each game is final (Fanatics from week 12, else DraftKings; DraftKings through week 11). ` +
    (R.graded.length ? `Graded so far: ${R.graded.map(wk).join(', ')}.` : `Nothing is graded yet: the ${R.weeks.map(wk).join(', ')} picks and parlays are saved and grade after the games, when the board is rebuilt on Monday.`);
  for (const id of ['cats', 'games', 'legend']) document.getElementById(id).replaceChildren();
  document.querySelector('.bar').style.display = 'none';
  const board = document.getElementById('board'); board.replaceChildren(); board.className = 'cols'; board.append(M.bar);
  if ((D.record || {}).win && (M.view === 'all' || M.view === 'parlays')) board.append(renderWinSplit(D.record.win, M.period, M.label));
  if (M.show('sim') && (M.view === 'sim' || (D.record && (D.record.sim || []).length))) board.append(renderSimRecord((D.record || {}).sim, { sport: 'nfl', period: M.period, label: M.label }));
  if (window.GGAI && !M.period && (M.view === 'all' || M.view === 'tests')) board.append(GGAI.card(D.aiRecord, D.aiOn));   // AI read shadow record
  const sg = (u) => `${u > 0 ? '+' : ''}${u.toFixed(2)}`;
  const mk = (title, sub, rows) => {
    const c = el('section', 'col'); const h = el('div', 'colhead'); h.append(el('h2', null, title), el('span', null, sub)); c.append(h);
    const wrap = el('div', 'tablewrap'); const tb = el('table', 'res'); const tbody = el('tbody');
    const hd = el('tr'); ['', 'Won–lost', 'Hit', 'Expected', 'Units', 'ROI'].forEach((x) => hd.append(el('th', x ? 'num' : null, x))); tbody.append(hd);
    for (const r of rows) {
      const tr = el('tr');
      [[r.group.replace(' (all suggestions)', '')], [`${r.won}–${r.lost}`, 'num'], [`${(r.hit * 100).toFixed(0)}%`, 'num'], [r.exp_hit < 0.01 ? '<1%' : `${(r.exp_hit * 100).toFixed(0)}%`, 'num dim'],
        [sg(r.units), 'num ' + (r.units >= 0 ? 'pos' : 'neg')], [`${r.roi >= 0 ? '+' : ''}${(r.roi * 100).toFixed(0)}%`, 'num ' + (r.roi >= 0 ? 'pos' : 'neg')]]
        .forEach(([v, cls]) => tr.append(el('td', cls || null, v)));
      tbody.append(tr);
    }
    tb.append(tbody); wrap.append(tb); c.append(wrap); return c;
  };
  const nBets = R.picks.length + R.parlays.groups.length + (R.legs || []).length + (R.cal || []).length;
  if (M.period && !nBets) board.append(el('div', 'empty', `Nothing graded for ${M.label} yet.`));
  const PH = D.record && D.record.parlay_hist;   // the Parlays view: every past slip leg by leg (head.html renderParlayHist; Thomas, 2026-12-04)
  const tileRows = (M.show('bets') ? R.picks.slice(0, 1) : []).concat(M.show('parlays') && !PH ? R.parlays.groups.filter((g) => /★/.test(g.group)).concat((R.legs || []).filter((g) => /★/.test(g.group))) : []);
  if (tileRows.length) {
    const tiles = el('div', 'tiles');
    for (const r of tileRows) {
      const t = el('div', 'tile');
      t.append(el('span', 'k', r.group), el('span', 'big', `${r.won}–${r.lost}`), el('span', 's', `${sg(r.units)} units · ${(r.hit * 100).toFixed(0)}% hit, model expected ${(r.exp_hit * 100).toFixed(0)}%`));
      tiles.append(t);
    }
    board.append(tiles);
  }
  if ((R.cal || []).length && M.show('chance')) board.append(renderCalibration(R.cal));
  if (R.picks.length && M.show('bets')) board.append(mk('Board picks', '1 unit each at the logged price', R.picks));
  if (PH && M.show('parlays')) board.append(renderParlayHist(PH, { sport: 'nfl', period: M.period, label: M.label }));
  else if (R.parlays.groups.length && M.show('parlays')) board.append(mk('Suggested parlays', 'every suggestion at each size (up to 6 a week), 1 unit each', R.parlays.groups));
  if (!PH && (R.legs || []).length && M.show('parlays')) board.append(mk('Legs in suggested parlays', 'each leg the suggestions chose, as a 1-unit straight bet at its logged price', R.legs));
  if (M.show('tests')) {
  const bt = el('section', 'col'); const bh = el('div', 'colhead'); bh.append(el('h2', null, 'Backtests'), el('span', null, 'before live tracking')); bt.append(bh);
  const ul = el('ul', 'notes');
  ['Game spreads against closing lines, 2023–25: 48–51% depending on the model version. Break-even at -110 is 52.4%, so no edge at the close.',
    'Game spreads against opening lines, 2019–20 (about 430 games): 53.8%, and the lines tended to move toward the picks. This is why game picks are made from Monday openers.',
    'Passing yards projections miss by about 53–57 yards a game, about 4 yards better than the season average or last 5 games.',
    'Game simulation for same-game parlays (fit on 2021–23, tested on 32,640 random same-game parlays from every 2024–25 game): where the simulation and multiplying the legs disagreed by 30%+, legs that tend to hit together hit 8.9% of the time (simulated 7.9%, multiplied 5.4%) and legs that work against each other 3.9% (simulated 3.4%, multiplied 5.7%). On real DraftKings props from 2025 weeks 7 and 12: 24.0% hit vs 22.8% simulated and 14.7% multiplied, and 6.9% vs 7.1% and 15.1%.',
    D.blind ? `Props blind test on week ${D.blind.week}: see the Week ${D.blind.week} test tab.` : null].filter(Boolean).forEach((x) => ul.append(el('li', null, x)));
  bt.append(ul); board.append(bt);
  }
  document.getElementById('foot').textContent = 'Picks are the board\'s categorized bets (Value, TD value, Optimal, Secure and the rest) on main over/under lines, game lines and TDs; alt lines aren\'t counted, since the main line already covers the player. They are saved the first time each week\'s board is built. Games that had already kicked off when the board was built are left out, so the record never counts a pick made after the fact. Suggested parlays are the Parlay builder\'s 6 suggestions at each leg count for the whole week and every market, in both Build for modes; ★ is the size it recommended. Legs in suggested parlays grades every leg those suggestions picked, alt lines included, as its own 1-unit straight bet; ★ legs are the ones in the recommended parlay. A parlay loses if any leg loses; push and void legs drop out, as at the books. A player who doesn\'t play voids his yards bet; an anytime TD with no touches counts as a loss. Grading uses free nflverse scores and stats, so it costs no odds credits. These are tracking picks, not bets.';
}
// ---- parlay builder ----
// My settings (board/site/settings.js, Thomas 2026-11-23): the user's max juice, minimum chance, hidden markets/teams/players
// and pinned favorites shape the suggestions here; with no settings every leg passes, as before
const GG = window.GGS || { ok: () => true, shown: () => true, pin: (x) => x, unit: () => 10, track: () => null, noteEl: () => null, x: {} };
const LEGS = D.legs || []; const LEG = Object.fromEntries(LEGS.map((l) => [l.id, l]));
const dec = (a) => (a > 0 ? 1 + a / 100 : 1 + 100 / -a);
// Book (Thomas, 2026-11-23): Fanatics first, DraftKings as the fallback when Fanatics doesn't offer a bet (books.py). A parlay
// sits at one book, so the builder works at one book at a time: Fanatics unless the "Book" switch says DraftKings. Every leg is
// re-priced at that book here (its edge and EV too); a leg only the other book offers keeps that book's price and stays out of
// suggestions and the betslip link.
// FanDuel (Thomas, 2026-11-23, My settings): its prices ride along on legs Fanatics or DraftKings offer (scripts/td_board.py);
// Open in FanDuel uses its addToBetslip ids (l.fd, from The Odds API's includeLinks)
const PBOOKS = ['Fanatics', 'DraftKings', 'FanDuel'];
const ABBR = { Fanatics: 'FAN', DraftKings: 'DK', FanDuel: 'FD' };
let BOOK = 'Fanatics'; try { const b = localStorage.getItem('props-book') || (window.GGS && GGS.get().at ? GGS.book() : null); if (PBOOKS.includes(b)) BOOK = b; } catch (e) {}
const bookN = Object.fromEntries(PBOOKS.map((b) => [b, LEGS.filter((l) => l.offers[b] != null).length]));
if (!bookN[BOOK]) BOOK = 'Fanatics';   // e.g. FanDuel picked before this board carried FanDuel prices
const FALL = [BOOK].concat(PBOOKS.filter((b) => b !== BOOK));
// Your book (Thomas, 2026-11-23): a two-sided bet (yards, receptions, spreads, totals, moneylines) takes the market's chance from
// that book's own two prices, margin removed, blended with the model as scripts/td_board.py does; one-sided bets (TDs, alt
// rungs) keep the books' consensus chance. Price, edge, EV and the betslip link are that book's.
const SIBS = {}; for (const l of LEGS) if (!l.alt && l.kind !== 'TD' && l.grp) (SIBS[l.grp] = SIBS[l.grp] || []).push(l);
const imp0 = (a) => 1 / dec(a);
for (const l of LEGS) {
  const b = FALL.find((x) => l.offers[x] != null); if (!b) continue;
  const sib = (SIBS[l.grp] || []).find((x) => x !== l && x.offers[b] != null);
  if (sib && l.model != null) {
    const pb = imp0(l.offers[b]) / (imp0(l.offers[b]) + imp0(sib.offers[b])), w = 0.5 * Math.min(1, Math.max(0.4, (pb - 0.03) / 0.22));
    l.book_p = Math.round(pb * 1e4) / 1e4; l.p = Math.round((w * l.model + (1 - w) * pb) * 1e4) / 1e4;
  }
  const d = dec(l.offers[b]); l.book = b; l.price = l.offers[b]; l.ev = l.p * d - 1; l.edge = l.p - 1 / d;
}
const atBook = (l) => l.offers[BOOK] != null;
// betslip link for a slip at the chosen book: Fanatics share-bet link (eventId:marketId:selectionId per leg, from The Odds API's
// includeLinks) or DraftKings ?outcomes=<sid>+<sid>. Returns [url, legs with a link].
function slipLink(ls) {
  if (BOOK === 'FanDuel') {   // addToBetslip?marketId[0]=..&selectionId[0]=.. (books.fanduel_url)
    const xs = ls.filter((l) => l.fd && atBook(l));
    return [xs.length ? 'https://sportsbook.fanduel.com/addToBetslip?' + xs.map((l, i) => { const [m, s] = l.fd.split(':'); return `marketId[${i}]=${encodeURIComponent(m)}&selectionId[${i}]=${encodeURIComponent(s)}`; }).join('&') : null, xs];
  }
  if (BOOK === 'Fanatics') {
    const xs = ls.filter((l) => l.fx && atBook(l));
    const legs = xs.map((l) => { const [eventId, marketId, selectionId] = l.fx.split(':'); return { eventId, marketId, selectionId }; });
    return [xs.length ? 'https://fanatics.onelink.me/5kut?deep_link_value=consume-betslip&af_force_deeplink=true&pid=share_bet&deep_link_sub1=' + encodeURIComponent(JSON.stringify({ legs })) : null, xs];
  }
  const xs = ls.filter((l) => l.sid && atBook(l));
  return [xs.length ? 'https://sportsbook.draftkings.com/?outcomes=' + xs.map((l) => encodeURIComponent(l.sid)).join('+') : null, xs];
}
const amer = (d) => (d >= 2 ? Math.round((d - 1) * 100) : -Math.round(100 / (d - 1)));
// "Line changed?" (board/site/lines.js, Thomas 2026-11-19): the user enters DraftKings' new line or price on a leg and the
// leg is re-priced here: yards/receptions from the yards model's outcome spread around the player's projection (log-normal
// through his median and middle half when the page has no stored spread), spreads and totals from the game model's normal
// margin/total. TDs, moneylines and alt rungs have fixed numbers, so only their price can change.
const KIND_MKT = { Rush: 'rush', Rec: 'rec', Recs: 'recs', Pass: 'pass' };
const YD_BY = Object.fromEntries(YD.map((p) => [p.pid + '-' + p.market, p]));
const numIn = (s) => { const m = String(s).match(/[+-]?\d+(\.\d+)?/); return m ? Number(m[0]) : null; };
const isSpread = (l) => l.kind === 'Game' && /-spread$/.test(l.key), isTotal = (l) => l.kind === 'Game' && /-total$/.test(l.key);
const GSD = D.gsd || { m: 13.0, t: 13.3 };   // game model sd (scripts/td_board.py SDM/SDT); week 11 values as a fallback
function nflModel(l, line) {
  if (isSpread(l)) return LineEdit.dist.normal(0, GSD.m, -line);            // more points = likelier to cover, either side
  if (isTotal(l)) { const o = LineEdit.dist.normal(0, GSD.t, line); return l.sl === 'Under' ? 1 - o : o; }
  const k = KIND_MKT[l.kind], y = k && !l.alt ? YD_BY[l.pid + '-' + k] : null; if (!y) return null;
  const dist = (D.ydist || {})[k], o = dist ? LineEdit.dist.emp(dist, y.projection, line) : LineEdit.dist.logn(y.median, y.q25, y.q75, line);
  return o == null ? null : l.sl === 'Under' ? 1 - o : o;
}
// ---- live odds (board/site/live.js, worker/odds-refresh.js; Thomas 2026-11-23) ----
// A game refreshed with "↻ Live odds" gets its legs re-priced from the Worker's answer before anything else here reads them:
// each book's price (and betslip id) where that book still offers the same number; for main lines a book moved (a spread,
// total or yards line), the leg follows the new number at its book, with the model's chance moved along the player's or
// game's spread (as "Line changed?" does); and a bet no book offers any more leaves the builder. The market's chance is
// re-taken from the book's two sides when both are listed, then blended with the model as scripts/td_board.py does.
const LIVE_STAMP = [D.season, D.week, D.taken, D.yardsTaken, D.altTaken].join('|');
const LIVE_BK = { fanatics: 'Fanatics', draftkings: 'DraftKings', fanduel: 'FanDuel' };
const NFL_TEAM = { ARI: 'Arizona Cardinals', ATL: 'Atlanta Falcons', BAL: 'Baltimore Ravens', BUF: 'Buffalo Bills', CAR: 'Carolina Panthers',
  CHI: 'Chicago Bears', CIN: 'Cincinnati Bengals', CLE: 'Cleveland Browns', DAL: 'Dallas Cowboys', DEN: 'Denver Broncos', DET: 'Detroit Lions',
  GB: 'Green Bay Packers', HOU: 'Houston Texans', IND: 'Indianapolis Colts', JAX: 'Jacksonville Jaguars', KC: 'Kansas City Chiefs',
  LV: 'Las Vegas Raiders', LAC: 'Los Angeles Chargers', LA: 'Los Angeles Rams', MIA: 'Miami Dolphins', MIN: 'Minnesota Vikings',
  NE: 'New England Patriots', NO: 'New Orleans Saints', NYG: 'New York Giants', NYJ: 'New York Jets', PHI: 'Philadelphia Eagles',
  PIT: 'Pittsburgh Steelers', SF: 'San Francisco 49ers', SEA: 'Seattle Seahawks', TB: 'Tampa Bay Buccaneers', TEN: 'Tennessee Titans', WAS: 'Washington Commanders' };
const nmKey = (s) => String(s || '').toLowerCase().replace(/[^a-z]/g, '').replace(/(jr|sr|ii|iii|iv)$/, '');
const LIVE_MK = { Rush: 'player_rush_yds', Rec: 'player_reception_yds', Recs: 'player_receptions', Pass: 'player_pass_yds' };
const fxOf = (link) => { try { const u = new URL(link), j = JSON.parse(u.searchParams.get('deep_link_sub1') || 'null'); const x = j && j.legs && j.legs[0]; return x ? [x.eventId, x.marketId, x.selectionId].join(':') : null; } catch (e) { return null; } };
const fdOf = (link) => { try { const u = new URL(link), m = u.searchParams.get('marketId'), s = u.searchParams.get('selectionId'); return m && s ? `${m}:${s}` : null; } catch (e) { return null; } };
// what a leg is in The Odds API's terms: { mk, who (normalized description or ''), name, pt (null = no number), main (its number can move), other }
function liveSpec(l) {
  const id = String(l.oid || l.id).replace(/~\d+$/, '');
  if (l.kind === 'Game') {
    if (/-moneyline$/.test(l.key)) return { mk: 'h2h', who: '', name: NFL_TEAM[l.sl], pt: null, other: (o) => o.name !== NFL_TEAM[l.sl] };
    if (isSpread(l)) { const t = String(l.sl).split(' ')[0], pt = numIn(String(l.sl).slice(t.length)); return { mk: 'spreads', who: '', name: NFL_TEAM[t], pt, main: true, other: (o, p) => o.name !== NFL_TEAM[t] && o.point === -p }; }
    if (isTotal(l)) return { mk: 'totals', who: '', name: l.sl, pt: numIn(l.label), main: true, other: (o, p) => o.name !== l.sl && o.point === p };
    return null;
  }
  if (id.startsWith('t-')) return { mk: 'player_anytime_td', who: nmKey(l.who), name: 'Yes', pt: null, other: (o) => o.name === 'No' };
  let y = /^y-.+-(Rush|Rec|Recs|Pass)-(Over|Under)-(-?[\d.]+)$/.exec(id);
  if (y) return { mk: LIVE_MK[y[1]], who: nmKey(l.who), name: y[2], pt: Number(y[3]), main: true, other: (o, p) => o.name !== y[2] && o.point === p };
  y = /^m-.+-(Rush|Rec|Recs|Pass)-(\d+)$/.exec(id);
  if (y) return { mk: LIVE_MK[y[1]] + '_alternate', who: nmKey(l.who), name: 'Over', pt: Number(y[2]) - 0.5, other: (o, p) => o.name === 'Under' && o.point === p };
  return null;
}
const LIVE_W = (pb) => 0.5 * Math.min(1, Math.max(0.4, (pb - 0.03) / 0.22));   // scripts/td_board.py's blend
const imp1 = (a) => 1 / dec(a);
const swapLine = (s, a, b, signed) => { if (typeof s !== 'string') return s; const f = (v) => (signed && v > 0 ? '+' : '') + String(Math.round(v * 100) / 100);
  for (const [x, y] of signed ? [[f(a), f(b)], [String(Math.abs(a)), String(Math.abs(b))]] : [[String(a), String(b)]]) { const re = new RegExp('(^|[^\\d.+-])' + x.replace(/[.+]/g, '\\$&') + '(?![\\d])'); if (re.test(s)) return s.replace(re, (m, p) => p + y); }
  return s; };
const LIVE = {};   // game -> { at, cached, stopped, moved, gone, repriced }
function applyLive(game, ev) {
  const books = {};   // book -> market key -> outcomes
  for (const b of ev.bookmakers || []) { const B = LIVE_BK[b.key]; if (!B) continue; books[B] = {}; for (const m of b.markets || []) books[B][m.key] = m.outcomes || []; }
  const S = (LIVE[game] = { at: ev.live && ev.live.at, cached: ev.live && ev.live.cached, stopped: ev.live && ev.live.stopped, moved: 0, gone: 0, repriced: 0, books: Object.keys(books) });
  if (!S.books.length) return;
  const specKey = (sp, pt) => [sp.mk, sp.who, sp.name, pt].join('|');
  const HAVE = new Set(LEGS.filter((l) => l.game === game).map((l) => { const sp = liveSpec(l); return sp ? specKey(sp, sp.pt) : ''; }));
  for (let i = LEGS.length - 1; i >= 0; i--) {
    const l = LEGS[i]; if (l.game !== game) continue;
    const sp = liveSpec(l); if (!sp) continue;
    const mine = (o) => o.name === sp.name && (!sp.who || nmKey(o.description) === sp.who);
    const look = {};   // book -> { o, outs } exact match, or { moved: point, o, outs }
    for (const B of S.books) {
      const outs = books[B][sp.mk]; if (!outs) continue;   // the book has no such market for this game now
      const ex = outs.find((o) => mine(o) && (sp.pt == null || o.point === sp.pt));
      if (ex) { look[B] = { o: ex, outs }; continue; }
      if (sp.main) { const mv = outs.find(mine); if (mv && mv.point != null) look[B] = { o: mv, outs, moved: mv.point }; }
    }
    const before = JSON.stringify(l.offers);
    const exact = S.books.filter((B) => look[B] && look[B].moved == null);
    let line = sp.pt, use = exact;
    if (!exact.length) {   // no book has the board's number: follow the home book's new one (main lines only)
      const mb = [l.book].concat(FALL).find((B) => look[B] && look[B].moved != null);   // the book the board priced it at first
      if (mb) { line = look[mb].moved; use = S.books.filter((B) => look[B] && look[B].o.point === line); }
    }
    for (const B of S.books) {   // a book in the answer prices this leg only at the number the leg now has
      if (!use.includes(B)) { delete l.offers[B]; continue; }
      const o = look[B].o; l.offers[B] = Math.round(o.price);
      // betslip ids: the new one when the answer has it; the board's own stays when the number didn't move (same bet)
      const keep = line === sp.pt;
      if (B === 'DraftKings') { if (o.sid) l.sid = o.sid; else if (!keep) delete l.sid; }
      if (B === 'Fanatics') { const v = fxOf(o.link); if (v) l.fx = v; else if (!keep) delete l.fx; }
      if (B === 'FanDuel') { const v = fdOf(o.link); if (v) l.fd = v; else if (!keep) delete l.fd; }
    }
    if (!Object.keys(l.offers).length) { LEGS.splice(i, 1); delete LEG[l.id]; S.gone++; continue; }   // off the board everywhere
    if (line !== sp.pt && HAVE.has(specKey(sp, line))) { LEGS.splice(i, 1); delete LEG[l.id]; continue; }   // the board already has a leg at the new number
    if (line !== sp.pt) {   // moved number: the model's chance follows the game's or player's spread from the board's number
      const v = LineEdit.anchored(nflModel(l, line), nflModel(l, sp.pt), l.model);
      if (v == null) { LEGS.splice(i, 1); delete LEG[l.id]; S.gone++; continue; }
      l.model = Math.round(v * 1e4) / 1e4; const sg = isSpread(l);
      for (const k of ['label', 'gt', 'sl']) l[k] = swapLine(l[k], sp.pt, line, sg);
      l.live = { line0: sp.pt, line }; S.moved++; HAVE.add(specKey(sp, line));
    }
    const b = FALL.find((x) => l.offers[x] != null), px = l.offers[b];
    const lk = look[b], oth = lk ? lk.outs.find((o) => (!sp.who || nmKey(o.description) === sp.who) && sp.other(o, line)) : null;
    let pb = l.book_p;
    if (oth && px != null) pb = imp1(px) / (imp1(px) + imp1(oth.price));
    else if (pb != null && l.price != null && px !== l.price) { let m = imp1(l.price) / pb; if (!(m >= 1 && m < 1.3)) m = 1.045; pb = Math.min(0.995, Math.max(0.005, imp1(px) / m)); }
    if (pb != null) { const w = LIVE_W(pb); l.book_p = Math.round(pb * 1e4) / 1e4; l.p = Math.round((w * l.model + (1 - w) * pb) * 1e4) / 1e4; }
    else l.p = l.model;
    const d = dec(px); l.book = b; l.price = px; l.ev = Math.round((l.p * d - 1) * 1e4) / 1e4; l.edge = Math.round((l.p - 1 / d) * 1e4) / 1e4;
    if (JSON.stringify(l.offers) !== before) S.repriced++;
  }
  liveAdd(game, books, S);
}
// New legs from a refresh (Thomas, 2026-12-02): the board carries every player's yards/receptions/passing projection and TD
// chance for the week (scripts/yards_picks.py writes D.proj; D.players has the TD model), so a prop or alt rung the refresh finds
// that the board doesn't have yet becomes a leg, priced as scripts/td_board.py would: model blended with the books' chance,
// the same flags (small role, Check role, model far from the line, season/trend disagrees). No extra credits.
const LIVE_KIND = { rush: 'Rush', rec: 'Rec', recs: 'Recs', pass: 'Pass' };
const ALT_OK = (kind, pt) => (kind === 'recs' ? pt >= 0.5 && pt <= 14.5 : kind === 'pass' ? (pt + 0.5) % 25 === 0 && pt >= 99.5 && pt <= 449.5 : (pt + 0.5) % 5 === 0 && pt >= 9.5 && pt <= 199.5);
const median = (xs) => { const a = xs.slice().sort((x, y) => x - y), n = a.length; return n ? (n % 2 ? a[(n - 1) / 2] : (a[n / 2 - 1] + a[n / 2]) / 2) : null; };
function liveFlag(l) {   // scripts/td_board.py's season / trend check, from the page's own game logs
  const LG_ = LOGS[l.pid]; if (!LG_ || l.flag || l.kind === 'TD' || /pass/.test(l.label)) return;
  const num = Number((String(l.label).match(/[\d.]+/) || [])[0]); if (!isFinite(num)) return;
  const line = l.kind === 'Milestone' ? num - 0.5 : num, over = l.kind === 'Milestone' || l.sl === 'Over';
  const rows = (LG_.g || []).filter((r) => r[3] != null), i = /rush/.test(l.label) ? 4 : /receptions/.test(l.label) ? 6 : 7;
  const hit = (r) => (over ? r[i] > line : r[i] < line), hits = rows.filter(hit).length;
  l.season = `${hits}/${rows.length}`;
  if (rows.length >= 4 && l.p >= 0.55 && hits / rows.length < 0.4) { l.flag = 'season disagrees'; return; }
  const last = rows.slice(-3); if (last.length === 3 && !last.some(hit)) l.flag = 'trend disagrees';
}
function liveAdd(game, books, S) {
  const made = {}, BKS = Object.keys(books);
  const outs = (B, mk, who) => (((books[B] || {})[mk]) || []).filter((o) => nmKey(o.description) === who);
  const leg = (id, base) => made[id] || (LEG[id] ? null : (made[id] = Object.assign({ id, offers: {}, bps: [], game, cat: '', live: { added: true } }, base)));
  const setId = (l, B, o) => { if (B === 'DraftKings' && o.sid) l.sid = o.sid; if (B === 'Fanatics') { const v = fxOf(o.link); if (v) l.fx = v; } if (B === 'FanDuel') { const v = fdOf(o.link); if (v) l.fd = v; } };
  for (const x of D.proj || []) {
    if (x.game !== game || !LIVE_KIND[x.kind]) continue;
    const K = LIVE_KIND[x.kind], who = nmKey(x.name), key = `${x.pid}-${K}`, unit = x.kind === 'recs' ? 'receptions' : `${K.toLowerCase()} yds`;
    const dist = (D.ydist || {})[x.kind];
    const pOver = (ln) => (dist ? LineEdit.dist.emp(dist, x.projection, ln) : LineEdit.dist.logn(x.median, x.q25, x.q75, ln));
    const base = { kind: K, who: x.name, team: x.team, pid: x.pid, key };
    const role = x.risky ? 'Check role' : x.regular ? '' : 'small role';
    // main line: each book's own number (skipped when the board already prices this player's main line)
    if (!LEGS.some((l) => l.key === key && !l.alt && /^y-/.test(l.id))) {
      for (const B of BKS) for (const o of outs(B, LIVE_MK[K], who)) {
        if (o.point == null || !['Over', 'Under'].includes(o.name)) continue;
        const pt = o.point, po = pOver(pt); if (po == null) continue;
        const far = x.kind === 'recs' ? Math.abs(x.projection - pt) >= 3 : pt > 0 && !(x.projection / pt >= 0.5 && x.projection / pt <= 2);
        const l = leg(`y-${x.pid}-${K}-${o.name}-${pt}`, Object.assign({}, base, { label: `${o.name} ${pt} ${unit}`, model: o.name === 'Over' ? po : 1 - po,
          grp: `y-${x.pid}-${K}-${pt}`, gt: `${x.name} ${pt} ${unit}`, sl: o.name, flag: far ? 'Check role' : role, _gap: pt > 0 ? Math.abs(x.projection - pt) / pt : 0 }));
        if (!l || l.offers[B] != null) continue;
        l.offers[B] = Math.round(o.price); setId(l, B, o);
        const oth = outs(B, LIVE_MK[K], who).find((y) => y.name !== o.name && y.point === pt);
        if (oth && B !== 'FanDuel') l.bps.push(imp1(o.price) / (imp1(o.price) + imp1(oth.price)));
      }
    }
    // alt rungs ("60+ rush yds"): Over only, one number, the books' median price over an estimated 6% margin
    const main = (LEGS.find((l) => l.key === key && !l.alt && l.sl === 'Over') || {}).label;
    const rungs = {};
    for (const B of BKS) for (const o of outs(B, LIVE_MK[K] + '_alternate', who)) if (o.name === 'Over' && o.point != null && ALT_OK(x.kind, o.point)) (rungs[o.point] = rungs[o.point] || []).push([B, o]);
    for (const [pt0, bo] of Object.entries(rungs)) {
      const pt = Number(pt0), m = Math.floor(pt + 0.5), po = pOver(pt); if (po == null) continue;
      const bp = Math.min(median(bo.map(([, o]) => imp1(o.price))) / 1.06, 0.995);
      if (!(0.5 * po + 0.5 * bp >= 0.05 && 0.5 * po + 0.5 * bp <= 0.97)) continue;   // scripts/td_board.py keeps 5-97%
      const l = leg(`m-${x.pid}-${K}-${m}`, Object.assign({}, base, { kind: 'Milestone', label: `${m}+ ${unit}`, model: po, alt: true, main: main ? numIn(main) : null,
        grp: `m-${x.pid}-${K}`, gt: `${x.name} alt ${unit}`, sl: `${m}+`, flag: role }));
      if (!l) continue;
      for (const [B, o] of bo) if (l.offers[B] == null) { l.offers[B] = Math.round(o.price); setId(l, B, o); if (B !== 'FanDuel') l.bps.push(bp); }
    }
  }
  // anytime TDs: the TD model's chance (D.players) against the books' median price
  for (const p of D.players || []) {
    if (p.game !== game || p.model == null) continue;
    const who = nmKey(p.name), bo = BKS.map((B) => [B, outs(B, 'player_anytime_td', who).find((o) => (o.name || 'Yes') === 'Yes')]).filter((z) => z[1]);
    if (!bo.length) continue;
    const l = leg(`t-${p.id}`, { kind: 'TD', who: p.name, pid: p.id, label: 'anytime TD', grp: `t-${p.id}`, gt: `${p.name} anytime TD`, sl: 'Yes', team: p.team,
      model: p.model / 100, key: `td-${p.id}`, flag: p.carries + p.targets < 3 ? 'small role' : '' });
    if (!l) continue;
    const bp = median(bo.map(([, o]) => imp1(o.price)));
    for (const [B, o] of bo) { l.offers[B] = Math.round(o.price); setId(l, B, o); if (B !== 'FanDuel') l.bps.push(bp); }
  }
  let added = 0;
  for (const l of Object.values(made)) {
    if (l.offers.Fanatics == null && l.offers.DraftKings == null) continue;   // FanDuel-only bets stay off the board, as on the server
    const bps = l.bps; delete l.bps;
    let pb = Math.min(0.99, Math.max(0.005, bps.length ? bps.reduce((a, b) => a + b, 0) / bps.length : l.model));
    const b = FALL.find((z) => l.offers[z] != null);
    if (!l.alt && l.kind !== 'TD') {   // two-sided: the market's chance from that book's own two prices, as for every other leg
      const sib = Object.values(made).concat(LEGS).find((y) => y !== l && y.grp === l.grp && y.offers && y.offers[b] != null);
      if (sib) pb = imp1(l.offers[b]) / (imp1(l.offers[b]) + imp1(sib.offers[b]));
    }
    const w = LIVE_W(pb);
    l.model = Math.round(l.model * 1e4) / 1e4; l.book_p = Math.round(pb * 1e4) / 1e4; l.p = Math.round((w * l.model + (1 - w) * pb) * 1e4) / 1e4;
    const d = dec(l.offers[b]); l.book = b; l.price = l.offers[b]; l.ev = Math.round((l.p * d - 1) * 1e4) / 1e4; l.edge = Math.round((l.p - 1 / d) * 1e4) / 1e4;
    // yards_picks.py "Check role": a value-looking side (60%+, 5%+ EV) whose projection is 25%+ off the line
    if (!l.flag && l._gap > 0.25 && l.p >= 0.6 && l.ev >= 0.05) l.flag = 'Check role';
    delete l._gap;
    liveFlag(l);
    LEGS.push(l); LEG[l.id] = l; added++;
    if (!l.alt && l.kind !== 'TD' && l.grp) (SIBS[l.grp] = SIBS[l.grp] || []).push(l);
  }
  if (added) S.added = (S.added || 0) + added;
}
if (window.GGLive) {
  const sv = GGLive.saved('nfl', LIVE_STAMP), EV = D.events || {}, now = Date.now();
  for (const [game, id] of Object.entries(EV)) {
    const j = sv[id], ko = D.starts && D.starts[game] ? Date.parse(D.starts[game]) : 0;
    if (j && (!ko || ko > now)) applyLive(game, j);
  }
  for (const b of PBOOKS) bookN[b] = LEGS.filter((l) => l.offers[b] != null).length;
}
async function liveRefresh(games, btn, out) {
  const ids = games.map((g) => [g, (D.events || {})[g]]).filter((x) => x[1]);
  if (!ids.length) { out.textContent = 'No live odds id for this game yet: it comes with the next NFL board run.'; return; }
  btn.disabled = true; btn.textContent = '↻ Checking…'; out.textContent = '';
  const errs = [];
  for (const [g, id] of ids) { const r = await GGLive.pull('nfl', LIVE_STAMP, id); if (r.error) errs.push(`${g}: ${r.error}`); }
  if (errs.length === ids.length) { btn.disabled = false; btn.textContent = '↻ Refresh odds'; out.textContent = errs.join(' '); return; }
  try { sessionStorage.setItem('nfl-live-msg', errs.join(' ')); sessionStorage.setItem('nfl-live-game', liveGame || ''); sessionStorage.setItem('nfl-live-sug', '1'); } catch (e) {}
  location.reload();   // every leg, chance and suggestion is rebuilt from the new prices, as the Book switch does
}
// "Refresh odds" sits at the top of the page, in the Next pull card (board/site/nextpull.js, Thomas 2026-11-30; it used to be
// in the parlay builder). A menu picks the game; left on its default it refreshes the game picked on the board, else the
// games in the parlay slip (up to 3).
let liveGame = null;
try { liveGame = sessionStorage.getItem('nfl-live-game') || null; sessionStorage.removeItem('nfl-live-game'); } catch (e) {}
function liveTop() {
  const host = document.getElementById('np-live');
  if (!host || !window.GGLive || !GGLive.on() || !D.events) return;
  host.hidden = false; host.parentNode.hidden = false; host.parentNode.classList.add('np-has-live');
  host.replaceChildren(); host.append(el('b', null, 'Refresh odds'));
  const now = Date.now(), open = (g) => !D.starts || !D.starts[g] || Date.parse(D.starts[g]) > now;
  const kick = (g) => (D.starts && D.starts[g] ? Date.parse(D.starts[g]) : 0);
  const openG = Object.keys(D.events).filter(open).sort((a, b) => kick(a) - kick(b));
  if (liveGame && !openG.includes(liveGame)) liveGame = null;
  const deflt = (state.picked.size ? [...state.picked] : [...new Set(slip.map((id) => LEG[id] && LEG[id].game).filter(Boolean))]).filter((g) => openG.includes(g)).slice(0, 3);
  const gs = liveGame ? [liveGame] : deflt;
  const out = el('span', 'dim np-say');
  if (openG.length) {
    const gsel = el('select'); gsel.setAttribute('aria-label', 'Game to refresh');
    gsel.append(new Option(deflt.length ? `${state.picked.size ? `Picked game${deflt.length > 1 ? 's' : ''}` : `Slip's game${deflt.length > 1 ? 's' : ''}`} (${deflt.join(', ')})` : 'Pick a game', ''));
    openG.forEach((g) => gsel.append(new Option(g, g)));
    gsel.value = liveGame || ''; gsel.onchange = () => { liveGame = gsel.value || null; liveTop(); };
    host.append(gsel);
  }
  if (gs.length) {
    const b = el('button', null, '↻ Refresh odds'); b.type = 'button'; b.onclick = () => liveRefresh(gs, b, out); host.append(b);
    const said = gs.filter((g) => LIVE[g] && LIVE[g].at).map((g) => { const S = LIVE[g]; return `${g} live ${GGLive.ago(S.at)}${S.moved ? ` (${S.moved} line${S.moved === 1 ? '' : 's'} moved)` : ''}${S.gone ? ` (${S.gone} bet${S.gone === 1 ? '' : 's'} gone)` : ''}${S.added ? ` (${S.added} new leg${S.added === 1 ? '' : 's'} added)` : ''}${S.stopped ? `. ${S.stopped}` : ''}`; });
    out.textContent = (said.length ? said.join('; ') + '. ' : '') + `Gets ${gs.join(', ')}'s current Fanatics, DraftKings and FanDuel odds and re-prices its legs. Odds pulled by anyone in the last 10 minutes are shared, so most taps cost nothing.`;
  } else out.textContent = openG.length ? 'Pick a game to get its current odds right now (no wait for the next pull).' : 'Every game on this board has kicked off.';
  try { const m = sessionStorage.getItem('nfl-live-msg'); if (m) { out.textContent = m + ' ' + out.textContent; sessionStorage.removeItem('nfl-live-msg'); } } catch (e) {}
  host.append(out);
  if (gs.length) {   // credits left today, and whether this game is free right now (someone pulled it in the last few minutes)
    const cr = el('span', 'np-cr'); host.append(cr);
    GGLive.status('nfl', D.events[gs[0]]).then((s) => {
      if (!s || !cr.isConnected) return;
      if (s.error) { cr.textContent = s.error; return; }
      const left = Math.max(0, s.cap - s.spent), pulls = Math.floor(left / 12), low = s.remaining != null && s.remaining < s.floor;
      const g = s.game || {}, fresh = gs.length === 1 && g.free;
      const head = low ? 'Live odds are paused: the odds account is saving its credits for the scheduled pulls.'
        : !left ? `Today's ${s.cap} live-odds credits are used up. They reset at midnight ET.`
        : fresh ? `Free right now: someone got ${gs[0]}'s odds ${GGLive.ago(g.at)}, so a tap uses that copy (0 credits).`
        : `A tap now costs up to ${12 * gs.length} credits${g.at ? ` (${gs[0]} was last pulled ${GGLive.ago(g.at)})` : ''}.`;
      cr.textContent = `${head} Today: ${s.spent} of ${s.cap} live-odds credits used, ${left} left (about ${pulls} fresh game pull${pulls === 1 ? '' : 's'}).${s.remaining != null ? ` Odds account: ${Number(s.remaining).toLocaleString()} credits left this month.` : ''}`;
    });
  }
  // every open game at once, after a confirm step that shows the credit cost (Thomas, 2026-12-01)
  if (openG.length > 1 && GGLive.allControl) host.append(GGLive.allControl('nfl', openG.map((g) => [g, D.events[g]]), 12, liveRefresh));
}
window.GGLiveTop = liveTop;
const GRP_LEGS = LEGS.reduce((a, l) => ((a[l.grp] = a[l.grp] || []).push(l), a), {});
// the board's yards tables show the home book's side of each prop (Fanatics, else DraftKings): follow the legs the user changed
function patchYD() {
  for (const p of YD) {
    if (!p._s0) p._s0 = { line: p.line, lean: p.lean, sides: JSON.stringify(p.sides) };
    p.sides = JSON.parse(p._s0.sides); p.line = p._s0.line; p.lean = p._s0.lean; p.edited = false;
    const K = p.market[0].toUpperCase() + p.market.slice(1);
    for (const side of ['Over', 'Under']) {   // your book's line and price for each side, where it has the prop
      const L = (YD_LEGS[`${p.pid}-${K}-${side}`] || [])[0]; if (!L) continue;
      p.sides[side] = Object.assign(p.sides[side] || {}, { line: numIn(L.label), price: L.offers[BOOK], book: BOOK, p: L.p, model: L.model, mkt: L.book_p, ev: L.ev });
    }
    if (Object.values(p.sides).some((x) => x.book === BOOK)) {
      const mine = Object.values(p.sides).find((x) => x.book === BOOK); p.line = mine.line;
      p.lean = Object.keys(p.sides).reduce((a, b) => (p.sides[b].ev > p.sides[a].ev ? b : a));
      p.ev = p.sides[p.lean].ev; p.p = p.sides[p.lean].p;
    }
    for (const [side, x] of Object.entries(p.sides)) {
      const L = PBOOKS.includes(x.book) ? LEG[`y-${p.pid}-${K}-${side}-${x.line}`] : null;
      if (L) x.leg = L.id;
      if (!L || !L.edited) continue;
      Object.assign(x, { line: L.edited.line, price: L.price, p: L.p, model: L.model, mkt: L.book_p, ev: L.ev }); p.edited = true;
    }
    if (p.edited) { const dk = Object.values(p.sides).find((x) => PBOOKS.includes(x.book)); if (dk) p.line = dk.line;
      p.lean = Object.keys(p.sides).reduce((a, b) => (p.sides[b].ev > p.sides[a].ev ? b : a)); }
  }
}
// the TD, yards and alt-line tables show your book's price wherever it has the bet (else the best price across books, as before)
const K_OF = { rush: 'Rush', rec: 'Rec', recs: 'Recs', pass: 'Pass' };
for (const p of TD) {
  const L = LEG['t-' + p.id]; if (!L || L.offers[BOOK] == null) continue;
  p.best = L.offers[BOOK]; p.bestBook = BOOK; p.ev = Math.round((p.model / 100 * dec(p.best) - 1) * 1000) / 10;
}
for (const p of MS) {
  for (const x of p.steps) {
    const L = LEG[`m-${p.pid}-${K_OF[p.market]}-${x.m}`]; if (!L || L.offers[BOOK] == null) continue;
    x.price = L.offers[BOOK]; x.bk = BOOK; x.n = 1; x.ev = Math.round((x.p * dec(x.price) - 1) * 1e4) / 1e4;
  }
  p.ev = Math.max(...p.steps.map((x) => x.ev));
}
const YD_LEGS = {}; for (const l of LEGS) { const m = /^y-(.+)-(Rush|Rec|Recs|Pass)-(Over|Under)-/.exec(l.id); if (m && l.offers[BOOK] != null) (YD_LEGS[`${m[1]}-${m[2]}-${m[3]}`] = YD_LEGS[`${m[1]}-${m[2]}-${m[3]}`] || []).push(l); }
LineEdit.setup({ sport: 'nfl', stamp: [D.season, D.week, D.taken, D.yardsTaken, D.altTaken].join('|'), legs: LEGS, fields: { pm: 'model', pb: 'book_p', pct: false },
  bar: (r) => r.p >= 0.55 && r.edge >= 0.01, barText: '55%+ to hit and edge 1+ pt',   // Most likely to hit's bar (modePool)
  inSlip: (l) => slip.includes(l.id), swap: (a, b) => { slip = slip.map((i) => (i === a ? b : i)); SS.idx = -1; saveSlip(); render(); },
  lineOf: (l) => (l.alt ? null : isSpread(l) ? numIn(l.sl) : isTotal(l) ? numIn(l.label) : KIND_MKT[l.kind] ? numIn(l.label) : null),
  signed: isSpread, model: nflModel, name: (l) => legName(l),
  weight: (l, pb) => 0.5 * Math.min(1, Math.max(0.4, (pb - 0.03) / 0.22)),   // same blend as scripts/td_board.py
  sibling: (l) => (GRP_LEGS[l.grp] || []).find((x) => x.id !== l.id && !x.alt) || null,
  onChange: () => { patchYD(); GROUPS.forEach((g) => { g.title = g.sides[0].gt; g.text = (g.title + ' ' + g.sides[0].game + ' ' + (g.sides[0].team || '')).toLowerCase(); }); render(); } });
patchYD();
const PK = 'props-parlay-v2';
const PS = { lim: 80, mkt: '', glim: {}, kinds: new Set(), mode: 'value', q: '', plus: true, clean: true, price: '', sort: 'edge', minp: 0.25, note: '', sel: {} };
try { const m = localStorage.getItem('props-mode'); PS.mode = ['likely', 'high', 'mix'].includes(m) ? m : 'value'; } catch (e) {}
// market filter: pick any mix of markets (e.g. TDs + Receptions); none picked = every market
try { PS.kinds = new Set(JSON.parse(localStorage.getItem('props-kinds') || '[]')); } catch (e) {}
if (PS.kinds.has('Milestone')) { PS.kinds.delete('Milestone'); ['AltRush', 'AltRec', 'AltRecs', 'AltPass'].forEach((k) => PS.kinds.add(k)); }   // old single 'Alt lines' filter
// for building slips an alt line also counts as its main market (so "Most likely to hit" can swap in a safer alt); the leg list keeps them apart
const kindOk = (l) => !PS.kinds.size || PS.kinds.has(mkt(l)) || (l.alt && PS.kinds.has('Alt' + mkt(l)));
const listOk = (l) => GG.shown(l) && (!PS.kinds.size || PS.kinds.has(l.alt ? 'Alt' + mkt(l) : mkt(l)));
// safer alt lines for a player's market (55%+, no flag), likeliest first. The list hint shows ones priced within 2 pts of
// fair (and says what the extra juice costs); "Most likely to hit" only takes fairly priced ones (edge 0+, see sugPool).
const ALT_BY_KEY = {};
for (const l of LEGS) if (l.alt && !l.flag && l.p >= 0.55 && l.edge >= -0.02 && atBook(l)) (ALT_BY_KEY[l.key] = ALT_BY_KEY[l.key] || []).push(l);
Object.values(ALT_BY_KEY).forEach((xs) => xs.sort((a, b) => b.p - a.p));
// "Secure" = 60%+ (on 2025 DraftKings lines, picks at 60%+ held up and 55-60% ones gave the profit back).
// A suggested Over on a yards or receptions line that isn't secure is swapped for the same player's alternate line
// ("40+ rec yds") that is 60%+ and fairly priced (edge 0+), likeliest first: a safer leg, and the parlay still pays.
// Alt lines are overs only, so a shaky Under stays as it is. SWAP_OF[alt id] = the main line it replaced (shown on the slip).
const SECURE = 0.6, SWAP_OF = {};
const ALT_MAIN = new Set(['Rush', 'Rec', 'Recs', 'Pass']);
function safer(l) {
  if (l.alt || !ALT_MAIN.has(l.kind) || l.sl !== 'Over' || l.p >= SECURE) return l;
  const a = (ALT_BY_KEY[l.key] || []).find((x) => x.p >= SECURE && x.edge >= 0 && x.p > l.p && kindOk(x) && inScope(x) && GG.ok(x));
  if (!a) return l;
  SWAP_OF[a.id] = l; return a;
}
const kindsName = () => [...PS.kinds].map((k) => MKTS.find((m) => m[0] === k)[1].toLowerCase()).join(' + ');
function toggleKind(k) {
  if (k === 'all') PS.kinds.clear(); else if (PS.kinds.has(k)) PS.kinds.delete(k); else PS.kinds.add(k);
  try { localStorage.setItem('props-kinds', JSON.stringify([...PS.kinds])); } catch (e) {}
}
// market of a leg, for the filter: game lines split into moneyline / spread / total
// alt lines (milestones like "40+ rec yds" or "5+ receptions"): mkt() gives their main market (Rush/Rec/Recs/Pass); their own category is 'Alt' + that
const mkt = (l) => (l.alt ? l.key.split('-').pop() : l.kind !== 'Game' ? l.kind : /moneyline/i.test(l.label) ? 'ML' : /^(Over|Under)/.test(l.label) ? 'Total' : 'Spread');
const MKTS = [['all', 'All'], ['ML', 'Moneyline'], ['Spread', 'Spread'], ['Total', 'Game total'], ['TD', 'TDs'], ['Pass', 'Pass yds'], ['Rush', 'Rush yds'], ['Rec', 'Rec yds'], ['Recs', 'Receptions'], ['AltRush', 'Alt rushing'], ['AltRec', 'Alt receiving'], ['AltRecs', 'Alt receptions'], ['AltPass', 'Alt passing']];
// one row per bet: both sides of an over/under or spread together, so either side can be picked
const GROUPS = Object.values(LEGS.reduce((acc, l) => { (acc[l.grp] = acc[l.grp] || { grp: l.grp, title: l.gt, kind: l.kind, sides: [] }).sides.push(l); return acc; }, {}))
  .map((g) => { g.sides.sort((a, b) => (a.sl === 'Over' ? -1 : b.sl === 'Over' ? 1 : 0)); g.flag = g.sides.map((x) => x.flag).find((f) => f && f !== 'season disagrees' && f !== 'trend disagrees') || '';
    if (g.sides[0].alt) g.sides.sort((a, b) => parseFloat(a.sl) - parseFloat(b.sl));
    g.mkt = (g.sides[0].alt ? 'Alt' : '') + mkt(g.sides[0]); g.text = (g.title + ' ' + g.sides[0].game + ' ' + (g.sides[0].team || '')).toLowerCase(); return g; });
const pts = (e) => `${e > 0 ? '+' : ''}${(e * 100).toFixed(1)} pts`;
const pct1 = (v) => (v < 0.1 ? (v * 100).toFixed(1) : (v * 100).toFixed(0)) + '%';
let slip = []; try { slip = (JSON.parse(localStorage.getItem(PK) || '[]')).filter((id) => LEG[id]); } catch (e) { slip = []; }
const saveSlip = () => { try { localStorage.setItem(PK, JSON.stringify(slip)); } catch (e) { /* storage unavailable */ } };
// game-log context for a leg (which stat and line to check each game against)
const logCtx = (l) => {
  if (l.kind === 'TD') return { kind: 'td' };
  if (l.kind === 'Game') return null;
  const num = Number((l.label.match(/[\d.]+/) || [])[0]);
  return { kind: /pass/.test(l.label) ? 'pass' : /rush/.test(l.label) ? 'rush' : /receptions/.test(l.label) ? 'recs' : 'rec', line: l.alt ? num - 0.5 : num, side: l.alt ? 'Over' : l.sl };
};
const legName = (l) => (l.kind === 'Game' ? (/^(Over|Under)/.test(l.label) ? `${l.game} ${l.label}` : l.label) : `${l.who} ${l.label}`);
// a parlay sits at one book: the one picked in the builder (Fanatics unless switched), else the other one if it has every leg
// Game simulation (board/site/sim.js, Thomas 2026-11-19): legs from the same game are drawn together with correlations
// measured on 2021-25 games, so a QB over and his WR's over hit together more often than multiplying says, and an RB over
// with his team losing big less often. Legs from different games multiply as before. null when sim.js didn't load.
const posOf = (l) => l.pos || (LOGS[l.pid] || {}).pos;
const simOf = (ls, shade = 0) => (window.GameSim && GameSim.ready('nfl') ? GameSim.nfl.parlay(ls, LEGS, posOf, shade) : null);
// Builders use the game simulation (Thomas, 2026-11-21): each next leg is chosen from the next few legs that fit (LINK_W, in
// the mode's order) by its chance given the legs already on the slip from its game. A leg that rises with them (a QB's yards and
// his receiver's, a favorite covering and its running back's yards) gains that extra chance; one that works against them loses it.
// The mode's own leg stays first unless another one is at least half a point better after the links. Legs from different
// games are unaffected, so multi-game slips are built as before. Same rule as parlays.py linked_pick().
const LINK_W = 6, LINK_EPS = 0.005;
const simLink = (a, b) => (window.GameSim && GameSim.ready('nfl') && GameSim.nfl.link ? GameSim.nfl.link(a, b, LEGS, posOf) : 1);
function linkedPick(c, slip, metric, link) {
  if (!slip.length || c.length < 2) return c[0];
  const gain = (l) => { let r = 1; for (const x of slip) if (x.game === l.game) r *= link(l, x); return Math.min(1, l.p * r) - l.p; };   // extra chance
  let best = c[0], bg = gain(best);
  for (const l of c.slice(1)) { const g = gain(l); if (g > bg + LINK_EPS && metric(l) + g > metric(best) + bg + LINK_EPS) { best = l; bg = g; } }
  return best;
}
function parlayMath(ids, priceOverride) {
  const ls = ids.map((i) => LEG[i]);
  const pInd = ls.reduce((a, l) => a * l.p, 1), sim = simOf(ls), p = sim ? sim.p : pInd;
  const at = PBOOKS.filter((b) => ls.every((l) => l.offers[b] != null)).map((b) => ({ b, d: ls.reduce((a, l) => a * dec(l.offers[b]), 1) }));
  at.sort((x, y) => (x.b === BOOK ? -1 : y.b === BOOK ? 1 : 0));
  const book = at.length ? at[0].b : null; const other = at[1] || null;
  const dBook = at.length ? at[0].d : ls.reduce((a, l) => a * dec(l.price), 1);
  const d = priceOverride ? dec(priceOverride) : dBook;
  return { ls, p, pInd, sim, d, dBook, book, other, ev: p * d - 1, be: 1 / d };
}
function warnings(ids) {
  const ls = ids.map((i) => LEG[i]); const w = [];
  const byGame = {}; ls.forEach((l) => { (byGame[l.game] = byGame[l.game] || []).push(l); });
  const sg = simOf(ls), sgOf = Object.fromEntries(((sg && sg.groups) || []).map((x) => [x.game, x]));
  for (const [g, xs] of Object.entries(byGame)) if (xs.length > 1) {
    const x = sgOf[g], r = x ? x.p / Math.max(1e-9, x.pInd) : 1;
    const how = !x ? 'Same-game legs move together, but the game simulation didn\'t load, so this chance treats them as independent.'
      : `The game simulation puts them at ${pct1(x.p)} to all hit, ${r >= 1.05 ? 'more than' : r <= 0.95 ? 'less than' : 'about the same as'} the ${pct1(x.pInd)} you get by multiplying them${r >= 1.05 ? ', because they tend to hit together' : r <= 0.95 ? ', because they work against each other' : ''}.`;
    w.push(['warn', `${xs.length} legs from ${g}. ${how} ${BOOK} prices same-game parlays with its own correlation math, so its payout is usually different from the legs' prices multiplied: enter the price its slip shows in "Your book's parlay price" for a true EV.`]);
  }
  const byKey = {}; ls.forEach((l) => { (byKey[l.key] = byKey[l.key] || []).push(l); });
  for (const xs of Object.values(byKey)) if (xs.length > 1) w.push(['bad', `${xs.map(legName).join(' and ')} are the same bet market twice. Most books won't allow it, and the chances aren't independent.`]);
  ls.filter((l) => started(l.game)).forEach((l) => w.push(['bad', `${l.game} has kicked off: the books have pulled their pregame lines, so ${legName(l)} won't load. Swap it out.`]));
  ls.filter((l) => l.ev < 0).forEach((l) => w.push(['bad', `${legName(l)} is negative EV on its own (${(l.ev * 100).toFixed(0)}%). It drags the whole parlay down.`]));
  ls.filter(RUSH_UNDER).forEach((l) => w.push(['warn', `${legName(l)}: main-line rushing Unders have hit 40% when the board said 60% this season (the model is slow to catch a back's growing role), so suggestions leave them out.`]));
  ls.filter((l) => l.flag).forEach((l) => w.push(['warn', `${legName(l)}: ${l.flag === 'Check role' ? 'role flag (missed time, moved down the depth chart, or the model and books disagree a lot)' : l.flag === 'season disagrees' ? `this side has hit only ${l.season} games this season, so the model may be leaning on an old role` : l.flag === 'trend disagrees' ? 'his last 3 games all went the other way, so the model may be behind a role change (an alt line that follows his trend is safer)' : 'small role, so the chance is less reliable'}.`]));
  ls.filter((l) => l.p < 0.25).forEach((l) => w.push(['warn', `${legName(l)} is a long shot (${pct1(l.p)}). Most of its EV rests on the model being right about a rare event, and it cuts the parlay's hit chance a lot.`]));
  if (!PBOOKS.some((b) => ls.every((l) => l.offers[b] != null))) {
    const only = ls.filter((l) => Object.keys(l.offers).length === 1).map((l) => `${legName(l)} (${Object.keys(l.offers)[0]} only)`);
    w.push(['bad', `No single book offers every leg${only.length ? ': ' + only.join(', ') : ''}. Remove it or pick ${BOOK}' own number for that bet.`]);
  }
  return w;
}
function verdict(m, n, ws) {
  if (!n) return null;
  if (!m.book) return ['bad', 'Can\'t place as one parlay', 'No one book offers every leg. See the notes below.'];
  if (m.ev >= 0 && ws.some((w) => w[0] === 'bad')) return ['bad', 'Fix the legs first', 'Positive on paper, but at least one leg is negative EV or doubles up a market. See the notes below.'];
  if (m.ev >= 0.08 && ws.some((w) => w[0] === 'warn')) return ['warn', 'Positive, with caveats', `EV of ${(m.ev * 100).toFixed(0)}% on the model\'s numbers, but some legs are flagged or share a game, so trust it less. See the notes below.`];
  if (m.ev < 0) return ['bad', 'Skip it', `The legs together are worth less than the payout pays. You lose about ${Math.abs(m.ev * 100).toFixed(0)} cents per dollar on average.`];
  if (m.ev < 0.08) return ['warn', 'Thin edge', 'Slightly positive on the model\'s numbers, but small enough that model error or a worse price at your book could wipe it out.'];
  return ['good', 'Worth taking on the model\'s numbers', `Positive EV of ${(m.ev * 100).toFixed(0)}%. Remember that the edges multiply: if each leg's true edge is half what the model thinks, so is much of this.`];
}
// game windows (Thursday night, Sunday 1 PM, ...) for the parlay builder
const winOf = (g) => {
  const h = Number(g.time.split(':')[0]);
  if (g.weekday === 'Sunday') return h < 12 ? 'Sunday morning' : h < 15 ? 'Sunday 1 PM' : h < 19 ? 'Sunday 4 PM' : 'Sunday night';
  return `${g.weekday} night`;
};
const GWIN = Object.fromEntries(games.map((g) => [g.game, winOf(g)]));
const WINS = [...new Set(games.map(winOf))];
const inScope = (l) => picked(l.game);
const winGames = (w) => games.filter((g) => winOf(g) === w).map((g) => g.game);
const winOn = (w) => state.picked.size > 0 && winGames(w).every((g) => state.picked.has(g));
const scopeName = () => {
  if (!state.picked.size) return 'the whole week';
  if (state.game !== 'all') return state.game;
  const ws = WINS.filter(winOn);   // the pick is exactly some windows: name them
  if (ws.reduce((n, w) => n + winGames(w).length, 0) === state.picked.size) return ws.join(' + ');
  return `${state.picked.size} games`;
};
// suggested parlay for the chosen game or window: clean, likely (55%+), underpriced (edge 3+ pts) legs at DraftKings.
// One game: up to 3 legs, one per player or market, at most 2 per team and 1 game line.
// Several games: the best leg from each game, up to 4.
// suggested parlays for the chosen scope and leg count, best edge first. Qualifying legs: no flag, DraftKings price,
// 55%+ and 3+ pts edge first, then near-value (52%+, 1.5+ pts). One leg per player or market, one game line per game,
// at most 2 legs per team in a single game. Across games: 1 leg per game (3 for slips over 6 legs). No leg is reused
// across suggestions, so each one is different.
// Legs picker (Thomas, 2026-11-19): any size from 1 to 12 from a menu. A size the usual rules can't fill is still built, with the
// next-best legs (relax levels in buildSlips); those legs are marked and warned about. ★ marks the best size among the usual ones.
const MAX_PICK = 12;
const SUG_SIZES = Array.from({ length: MAX_PICK }, (_, i) => i + 1);
const nLegs = (k) => `${k} leg${k === 1 ? '' : 's'}`;
const sizeName = (k) => (k === 1 ? 'Straight' : String(k));
const SS = { size: null, idx: -1 };
try { SS.size = +localStorage.getItem('props-legs-v2') || null; } catch (e) {}   // v2: everyone starts on 2 legs again (2026-12-19)
let SAVED = []; try { SAVED = JSON.parse(localStorage.getItem('props-saved') || '[]').map((s) => ({ ...s, legs: s.legs.filter((id) => LEG[id]) })).filter((s) => s.legs.length); } catch (e) { SAVED = []; }
const saveSaved = () => { try { localStorage.setItem('props-saved', JSON.stringify(SAVED)); } catch (e) {} };
// "Most likely to hit": 3+ leg slips lead with alternate lines that are 70%+ (up to 3 pts juice, -500 or longer), likeliest first, so
// bigger parlays are built from legs that are likely to hit; the likely pool fills in after them (same rule in parlays.py).
// "Best value" is unchanged.
// Alt juice (Thomas, 2026-11-15): DraftKings prices 70%+ alt rungs with heavy margin, so almost none were fairly priced and
// Most likely to hit fell back to main lines. A rung may now cost up to 3 pts of juice, but not shorter than -500, so it still pays.
const ALT_FIRST_P = 0.7, ALT_FIRST_SIZE = 3, ALT_JUICE = 0.03, ALT_MIN_PRICE = -500;
const altFirstOk = (l) => l.p >= ALT_FIRST_P && l.edge >= -ALT_JUICE && l.offers[BOOK] >= ALT_MIN_PRICE;
// High hit and 2-leg mix (Thomas, 2026-11-27: he cares about slips hitting more than edge). A backtest on every graded board had
// 2-leg slips of 75%+ legs win 18 of 25 at about -180, and 3-leg ones lose. High hit = legs 75%+ to hit, -400 or longer, no flags,
// likeliest first, up to 3 legs, never filled with weaker legs. 2-leg mix = the top Most likely to hit and Best value suggestions
// together (both 2-leg sets made money), no leg twice. Same rules as parlays.py (HIGH_P, _mix).
// Main-line rushing Unders stay out of every suggestion: they hit 40% where the board said 60% (43 graded legs at 55%+).
const HIGH_P = 0.75, HIGH_MIN_PRICE = -400, HIGH_MAX = 3;
// Best value: straights and 2-leg slips only (Thomas, 2026-12-19): its 3+ leg suggestions went 6-120 (about -50%), while
// straights made +5% and 2-leg slips +10%. Same rule in parlays.py (VALUE_SIZES).
const VALUE_MAX = 2;
const RUSH_UNDER = (l) => l.kind === 'Rush' && !l.alt && l.sl === 'Under';
const MODE_NAME = { value: 'Best value', likely: 'Most likely to hit', high: 'High hit', mix: '2-leg mix' };
const byChance = () => PS.mode !== 'value';
function withMode(m, fn) { const o = PS.mode; PS.mode = m; try { return fn(); } finally { PS.mode = o; } }
// Parlays tab window slips (Thomas, 2027-01-01): only legs at -140 or shorter (nflmodel/winrec.py WIN_MAX_PRICE); set by liveSug only
const WIN_MAX_PRICE = -140; let WIN_SHORT = false;
function sugPool(size = 1) {
  const ok = (l) => inScope(l) && !l.flag && !RUSH_UNDER(l) && atBook(l) && kindOk(l) && !started(l.game) && GG.ok(l) && (!WIN_SHORT || l.offers[BOOK] <= WIN_MAX_PRICE);
  if (PS.mode === 'high') return LEGS.filter((l) => ok(l) && l.p >= HIGH_P && l.offers[BOOK] >= HIGH_MIN_PRICE).sort((a, b) => b.p - a.p || b.edge - a.edge);
  if (PS.mode === 'likely' && size >= ALT_FIRST_SIZE) {
    const first = LEGS.filter((l) => l.alt && ok(l) && altFirstOk(l)).sort((a, b) => b.p - a.p || b.edge - a.edge);
    return dedupe(first.concat(modePool(ok)));
  }
  return modePool(ok);
}
function modePool(ok) {
  // Most likely to hit: the highest-chance legs that still pay more than they risk on average (edge 1+ pt, 55%+)
  // Alt lines join when fairly priced (edge 0+): a slip holds one leg per player and market, so the likelier of the main line
  // and its alt line wins (e.g. 3+ receptions at 84% over Over 4.5 at 58%)
  if (PS.mode !== 'value') return dedupe(LEGS.filter((l) => ok(l) && l.p >= 0.55 && (l.alt ? l.edge >= 0 : l.edge >= 0.01)).map(safer).sort((a, b) => b.p - a.p || b.edge - a.edge));
  // best value: legs keep their main line's place in the edge ranking when an alt line stands in for them
  const v = LEGS.filter((l) => ok(l) && l.p >= 0.55 && l.edge >= 0.03).sort((a, b) => b.edge - a.edge);
  const nv = LEGS.filter((l) => ok(l) && !(l.p >= 0.55 && l.edge >= 0.03) && l.p >= 0.52 && l.edge >= 0.015).sort((a, b) => b.edge - a.edge);
  return dedupe(v.concat(nv).map(safer));
}
const dedupe = (xs) => { const seen = new Set(); return xs.filter((l) => !seen.has(l.id) && seen.add(l.id)); };
// market family, for mixing markets within a slip (alt and main lines of a stat are one family)
function fam(L) {
  if (L.kind === 'Milestone') return (L.key || '').split('-').pop().toLowerCase();
  let k = L.kind.toLowerCase(); if (k.startsWith('alt ')) k = k.slice(4);
  return k === 'shots on goal' ? 'shots' : k;
}
// Shuffle (Thomas, 2026-11-21): goes through every suggestion once, in random order, before any repeats
let BAG = [];
function shuffleIdx(cur, n) {
  BAG = BAG.filter((i) => i < n && i !== cur);
  if (!BAG.length) { BAG = [...Array(n).keys()].filter((i) => i !== cur); for (let i = BAG.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [BAG[i], BAG[j]] = [BAG[j], BAG[i]]; } }
  return BAG.shift();
}
// up to n slips: at most half of a slip from one market family when the pool allows. Suggestions never share a leg, a player,
// a market (two lines of one prop) or a game's winner (moneyline and spread of one game), so Shuffle flips between slips that don't
// all hit or all lose together (Thomas, 2026-11-21). When the pool runs out, fewer slips are shown. Same rule as parlays.py many().
// used: what earlier suggestions took (filled in as slips are added). pick(pool, size, allowed, cap) -> array of legs or null
const WIN_MKT = /-(moneyline|spread)$/;
const ties = (L) => [L.id, 'k:' + L.key, ...(L.kind !== 'Game' && L.who ? ['p:' + L.who] : []), ...(L.kind === 'Game' && WIN_MKT.test(L.key || '') ? ['w:' + L.game] : [])];
function many(pool, size, n, pick, used = new Set()) {
  const out = [], cap = size < 2 ? size : Math.ceil(size / 2);
  const allowed = (L) => !ties(L).some((t) => used.has(t));
  for (let s = 0; s < n; s++) {
    let slip = null;
    for (const c of [cap, size]) { slip = pick(pool, size, allowed, c); if (slip) break; }
    if (!slip) break;
    out.push(slip.map((L) => L.id)); slip.forEach((L) => ties(L).forEach((t) => used.add(t)));
  }
  return out;
}
// next-best legs: every other DraftKings leg in scope, not yet started, ranked like the mode (chance for Most likely to hit,
// edge for Best value), with unflagged legs priced -500 or longer and 40%+ to hit ahead of the rest
// fill order (Thomas, 2026-11-19): alt-line rungs that are 60%+ to hit and priced -500 or longer go first (likeliest first, since
// they hit more often than next-best main lines), then the next-best legs. Boards with no alt lines saved go straight to next-best.
const FILL_ALT_P = 0.6, FILL_ALT_MIN = -500;
const fillTag = (L) => (L.alt ? 'alt line' : 'next-best');
const HAS_ALT = LEGS.some((l) => l.alt);
// "2 alt lines and 1 next-best leg" for the warnings and the share card
function fillWords(ls) {
  const a = ls.filter((l) => l.alt).length, b = ls.length - a, w = [];
  if (a) w.push(`${a} alt line${a === 1 ? '' : 's'}`); if (b) w.push(`${b} next-best leg${b === 1 ? '' : 's'}`);
  return w.join(' and ');
}
const fillHow = () => (HAS_ALT ? 'likely alt lines first (60%+ to hit), then next-best legs' : 'the next-best legs');
function fillPool() {
  const by = byChance() ? (a, b) => b.p - a.p || b.edge - a.edge : (a, b) => b.edge - a.edge || b.p - a.p;
  const ls = LEGS.filter((l) => inScope(l) && atBook(l) && !RUSH_UNDER(l) && kindOk(l) && !started(l.game) && GG.ok(l));
  const ok = (l) => !l.flag && l.offers[BOOK] >= ALT_MIN_PRICE && l.p >= 0.4;
  const alt = ls.filter((l) => l.alt && !l.flag && l.p >= FILL_ALT_P && l.offers[BOOK] >= FILL_ALT_MIN).sort((a, b) => b.p - a.p || b.edge - a.edge);
  const rest = ls.filter((l) => !alt.includes(l));
  // Most likely to hit never fills with longshots (under 40% to hit, e.g. a +360 anytime TD): a shorter slip beats a junk leg (Thomas, 2026-11-24)
  const junk = (x) => byChance() && x.p < 0.4;
  return alt.concat(rest.filter(ok).sort(by), rest.filter((l) => !ok(l) && !junk(l)).sort(by));
}
// relax: 0 = usual rules; 1 = next-best legs fill in after the usual ones; 2 = also any number of legs per game, team and market;
// 3 = also more than one leg per player (still one per market); 4 = as many legs as the scope has (shorter than asked if it runs out)
function buildSlips(size, n = 6, relax = 0, used = new Set()) {
  let pool = sugPool(size);
  if (relax) pool = dedupe(pool.concat(fillPool()));
  pool = GG.pin(pool);   // pinned teams and players first (My settings)
  const nG = new Set(pool.map((l) => l.game)).size, one = state.game !== 'all' || nG === 1;   // a window can hold just one game
  // across games: 1 leg per game, more only when the scope has too few games to fill the slip (max 3 per game)
  const perGame = one || relax >= 2 ? size : Math.min(3, Math.max(size > 6 ? 3 : 1, Math.ceil(size / nG)));
  const metric = byChance() ? (l) => l.p : (l) => l.edge;
  return many(pool, size, n, (pool, size, allowed, cap) => {
    if (relax >= 2) cap = size;
    const pick = [], g = {}, gl = {}, team = {}, fm = {};
    const fits = (l) => {
      if (!allowed(l) || (g[l.game] || 0) >= perGame || (fm[fam(l)] || 0) >= cap) return false;
      if (pick.some((x) => x.key === l.key || (relax < 3 && x.kind !== 'Game' && l.kind !== 'Game' && x.who === l.who))) return false;
      if (l.kind === 'Game') return !gl[l.game];
      return !(one && size <= 3 && relax < 2 && (team[l.team || ''] || 0) >= 2);
    };
    while (pick.length < size) {
      const c = []; for (const l of pool) if (fits(l) && c.push(l) >= LINK_W) break;
      if (!c.length) break;
      const l = linkedPick(c, pick, metric, simLink);
      if (l.kind === 'Game') gl[l.game] = 1;
      else if (one && size <= 3 && relax < 2) team[l.team || ''] = (team[l.team || ''] || 0) + 1;
      pick.push(l); g[l.game] = (g[l.game] || 0) + 1; fm[fam(l)] = (fm[fam(l)] || 0) + 1;
    }
    return pick.length >= size || (relax >= 4 && pick.length) ? pick : null;
  }, used);
}
// the first relax level that builds at least one slip of k legs, and which level it was
// Suggestions share no legs (many()), so when the usual legs run out before 6 slips, more slips are made from the next-best legs
// (marked ⚠, like any filled slip) so Shuffle still has different slips to flip to. fills: each slip's relax level.
function slipsFor(k) {
  if (PS.mode === 'high') { const s = k <= HIGH_MAX ? buildSlips(k, 6, 0) : []; return { slips: s, fill: 0, fills: s.map(() => 0) }; }   // never filled
  if (PS.mode === 'mix') {   // Most likely to hit and Best value, alternating, skipping a slip that repeats a leg
    const src = [withMode('likely', () => slipsFor(k)), withMode('value', () => slipsFor(k))], seen = new Set(), slips = [], fills = [];
    for (let i = 0; i < 6; i++) for (const x of src) {
      const s = x.slips[i]; if (!s || s.some((id) => seen.has(id))) continue;
      s.forEach((id) => seen.add(id)); slips.push(s); fills.push(x.fills[i] || 0);
    }
    return { slips: slips.slice(0, 6), fill: fills[0] || 0, fills: fills.slice(0, 6) };
  }
  for (let r = 0; r <= 4; r++) {
    const used = new Set(), s = buildSlips(k, 6, r, used); if (!s.length) continue;
    const fills = s.map(() => r);
    if (r === 0 && s.length < 6) { const more = buildSlips(k, 6 - s.length, 1, used); s.push(...more); more.forEach(() => fills.push(1)); }
    return { slips: s, fill: r, fills };
  }
  return { slips: [], fill: 0, fills: [] };
}
// Kelly bankroll growth of a slip at the chosen book, each leg's chance cut 2 points for model error
function growth(ids) {
  const sm = simOf(ids.map((id) => LEG[id]), 0.02);
  const p = sm ? sm.p : ids.reduce((a, id) => a * Math.max(0.01, LEG[id].p - 0.02), 1), b = ids.reduce((a, id) => a * dec(LEG[id].price), 1) - 1;
  const f = (b * p - (1 - p)) / b; if (f <= 0) return 0;
  return p * Math.log(1 + f * b) + (1 - p) * Math.log(1 - f);
}
function sugState() {
  const top = {}; withMode(PS.mode === 'mix' ? 'likely' : PS.mode, () => SUG_SIZES.forEach((k) => { if (PS.mode === 'high' && k > HIGH_MAX) return; if (PS.mode === 'value' && k > VALUE_MAX) return; const t = buildSlips(k, 1)[0]; if (t) top[k] = growth(t); }));   // each size's top slip, built once
  const sizes = SUG_SIZES.filter((k) => k in top);
  // best parlay size by growth; when no parlay has positive growth (or none can be built), suggest a straight bet
  // (High hit and 2-leg mix: 2 legs, the size the backtest backed)
  const ps = sizes.filter((k) => k > 1 && top[k] > 0);
  // ★ = 2 legs in every mode (Thomas, 2026-12-19): the growth pick kept landing on 6-11 leg slips that went 5-19, while 2-leg
  // Most likely to hit slips made +17%. Straight bet only when no 2-leg slip can be built.
  void ps;
  const best = sizes.includes(2) ? 2 : sizes.includes(1) ? 1 : null;
  let size = SS.size >= 1 && SS.size <= MAX_PICK ? SS.size : best || 1;
  if (PS.mode === 'high' && size > HIGH_MAX) size = 2;
  if (PS.mode === 'value' && size > VALUE_MAX) size = VALUE_MAX;
  const { slips, fills } = slipsFor(size);
  return { sizes, best, size, slips, fills, get fill() { return fills[Math.max(0, SS.idx)] || 0; } };   // fill: the shown slip's relax level
}
function renderWins() {
  const box = document.getElementById('cats'); box.replaceChildren();
  for (const k of ['all', ...WINS]) {
    const n = k === 'all' ? games.length : games.filter((g) => winOf(g) === k).length;
    const b = el('button', 'chip'); b.type = 'button'; b.append(el('span', null, k === 'all' ? 'Whole week' : k), el('b', null, String(n)));
    b.setAttribute('aria-pressed', k === 'all' ? !state.picked.size : winOn(k));
    b.onclick = () => {   // windows toggle: several can be on at once
      if (k === 'all') setPicked([]);
      else { const s = new Set(state.picked), gs = winGames(k); if (winOn(k)) gs.forEach((g) => s.delete(g)); else gs.forEach((g) => s.add(g)); setPicked(s); }
      PS.note = ''; render(); };
    box.append(b);
  }
}
// My record (settings.html): a saved slip is also kept there and graded from ESPN once its games finish
function trackSlip(title) {
  const m = parlayMath(slip);
  GG.track('nfl', slip.map((i) => LEG[i]), { title: 'NFL · ' + title, day: `${D.season}_wk${String(D.week).padStart(2, '0')}`, price: amer(m.d), p: m.p, book: m.book || BOOK,
    name: legName, start: (l) => STARTS[l.game], x: (l) => (GG.x.nfl ? GG.x.nfl(l, D.season, D.week) : null) });
}
function renderParlay() {
  document.getElementById('lede').textContent = 'Build a parlay from any priced leg this week: game lines, touchdowns, yards and receptions over/unders, and milestones. The slip shows the chance it hits, the payout, the EV, and a verdict on whether it is worth taking.';
  document.getElementById('legend').innerHTML = '<span><i class="leanmark" style="margin:0 4px 0 0">★</i>Our lean on an over/under or spread</span><span>Alt lines: <i class="leanmark" style="margin:0 2px 0 0">★</i>best EV, <i class="likemark" style="margin:0 2px 0 0">✓</i>most likely to hit at a fair price</span><span>Tap a side or line to see its chance, edge and EV, then Add it. You can always go against our lean.</span>';
  document.querySelector('.bar').style.display = 'none';
  renderWins(); renderGames();
  const board = document.getElementById('board'); board.replaceChildren(); board.className = 'cols pl';
  // picker
  const pick = el('section', 'col'); const ph = el('div', 'colhead'); ph.append(el('h2', null, 'Add legs'), el('span', null, '')); pick.append(ph);
  const ctl = el('div', 'plctl');
  const q = el('input'); q.type = 'search'; q.placeholder = 'Search a player, team or game'; q.value = PS.q; q.setAttribute('aria-label', 'Search legs');
  q.oninput = (e) => { PS.q = e.target.value; drawList(); };
  const seg = el('div', 'seg');
  seg.setAttribute('aria-label', 'Markets (pick one or more)');
  const segl = el('span', 'dim seglab', 'Markets: tap one or more');
  for (const [k, t] of MKTS) {
    const n = k === 'all' ? 0 : GROUPS.filter((g) => g.mkt === k && inScope(g.sides[0])).length;
    if (k !== 'all' && !n) continue;
    const b = el('button', null, t); b.type = 'button'; b.setAttribute('aria-pressed', k === 'all' ? !PS.kinds.size : PS.kinds.has(k));
    b.onclick = () => { toggleKind(k); SS.idx = -1; renderParlay(); }; seg.append(b);
  }
  const tg = el('label', 'tog'); const cb = el('input'); cb.type = 'checkbox'; cb.checked = PS.plus; cb.onchange = (e) => { PS.plus = e.target.checked; drawList(); };
  tg.append(cb, document.createTextNode(' Positive EV side only (not alt lines)'));
  const tg2 = el('label', 'tog'); const cb2 = el('input'); cb2.type = 'checkbox'; cb2.checked = PS.clean; cb2.onchange = (e) => { PS.clean = e.target.checked; drawList(); };
  tg2.append(cb2, document.createTextNode(' Hide flagged roles (not alt lines)'));
  const so = el('select'); so.setAttribute('aria-label', 'Sort legs');
  for (const [v, t] of [['edge', 'Sort: best balance (edge)'], ['ev', 'Sort: highest EV'], ['p', 'Sort: most likely']]) { const o = el('option', null, t); o.value = v; so.append(o); }
  so.value = PS.sort; so.onchange = (e) => { PS.sort = e.target.value; drawList(); };
  const mp = el('div', 'seg'); mp.setAttribute('aria-label', 'Minimum chance');
  for (const [v, t] of [[0, 'Any chance'], [0.25, '25%+'], [0.4, '40%+'], [0.55, '55%+'], [0.7, '70%+']]) {
    const b = el('button', null, t); b.type = 'button'; b.setAttribute('aria-pressed', PS.minp === v); b.onclick = () => { PS.minp = v; renderParlay(); }; mp.append(b);
  }
  ctl.append(q, segl, seg, so, mp, tg, tg2); pick.append(ctl);
  const list = el('div', 'pllist'); pick.append(list);
  function drawList() {
    const qq = PS.q.trim().toLowerCase();
    // alt ladders: show every player with alt lines, flagged or not (most alt lines carry extra juice, so 'Positive EV only' would hide nearly all);
    // the ★ and ✓ marks point to the best lines in each row
    const okSide = (l) => (!PS.plus || l.ev > 0 || l.alt) && l.p >= PS.minp;
    const metric = PS.sort === 'ev' ? (l) => l.ev : PS.sort === 'p' ? (l) => l.p : (l) => l.edge;
    const all = GROUPS.filter((g) => inScope(g.sides[0]) && listOk(g.sides[0]) && (!PS.clean || !g.flag || g.sides[0].alt)
      && (!qq || g.text.includes(qq)) && g.sides.some(okSide))
      .map((g) => ({ g, m: Math.max(...g.sides.filter(okSide).map(metric)) - (g.flag ? 10 : 0) })).sort((a, b) => b.m - a.m);   // flagged rows after the rest
    // with several markets picked, give each market its share of the list so one market (e.g. TDs) can't crowd out the rest
    let top = all.slice(0, PS.lim);
    if (PS.kinds.size > 1) {
      const per = Math.ceil(PS.lim / PS.kinds.size), seen = {};
      top = all.filter((x) => { const k = x.g.mkt; seen[k] = (seen[k] || 0) + 1; return seen[k] <= per; });
    }
    // phones and tablets (Thomas, 2026-12-04): one market dropdown; picking a market opens its players. A search lists every match.
    if (matchMedia('(max-width: 1024px)').matches && !qq) {
      const by = {}; for (const x of all) (by[x.g.mkt] = by[x.g.mkt] || []).push(x.g);
      const keys = MKTS.map(([k]) => k).filter((k) => by[k]);
      const mname = (k) => MKTS.find((m) => m[0] === k)[1];
      ph.lastChild.textContent = `${all.length} bets`;
      list.replaceChildren();
      if (!keys.length) { list.append(el('div', 'empty', 'Nothing matches. Try another search or turn off Positive EV only.')); return; }
      if (!keys.includes(PS.mkt)) PS.mkt = keys.length === 1 ? keys[0] : '';
      const mrow = el('div', 'mpick');
      const ms = el('select', 'mselect'); ms.setAttribute('aria-label', 'Market');
      ms.append(new Option(`Pick a market (${keys.length} markets)`, ''));
      for (const k of keys) {
        const gl = by[k], best = Math.max(...(gl.find((g) => !g.flag) || gl[0]).sides.map(metric));
        ms.append(new Option(`${mname(k)} · ${gl.length} bet${gl.length > 1 ? 's' : ''} · best ${PS.sort === 'p' ? pct(best) : PS.sort === 'ev' ? `EV ${best > 0 ? '+' : ''}${(best * 100).toFixed(0)}%` : `edge ${pts(best)}`}`, k));
      }
      ms.value = PS.mkt; ms.onchange = () => { PS.mkt = ms.value; drawList(); };
      mrow.append(ms); list.append(mrow);
      if (!PS.mkt) { list.append(el('div', 'empty mhint', 'Pick a market to see its players and lines.')); return; }
      const k = PS.mkt, gl = by[k], lim = PS.glim[k] || 25;
      for (const g of gl.slice(0, lim)) list.append(groupRow(g));
      if (gl.length > lim) {
        const more = el('button', 'lnk more', `Show more ${mname(k)} (${gl.length - lim} left)`); more.type = 'button';
        more.onclick = () => { PS.glim[k] = lim + 25; drawList(); }; list.append(more);
      }
      return;
    }
    const gs = top.map((x) => x.g);
    ph.lastChild.textContent = `${gs.length < all.length ? `top ${gs.length} of ${all.length}` : gs.length} bets`;
    list.replaceChildren();
    if (!gs.length) list.append(el('div', 'empty', 'Nothing matches. Try another search or turn off Positive EV only.'));
    for (const g of gs) list.append(groupRow(g));
    if (gs.length < all.length) {
      const more = el('button', 'lnk more', `Show more (${all.length - gs.length} left)`); more.type = 'button';
      more.onclick = () => { PS.lim += 80; drawList(); }; list.append(more);
    }
  }
  function groupRow(g) {
    const r = el('div', 'leg'); const w = el('div', 'who'); const l0 = g.sides[0];
    const kindName = l0.kind === 'Milestone' ? MKTS.find((m) => m[0] === g.mkt)[1] : l0.kind === 'Game' ? 'Game line' : l0.kind === 'TD' ? 'Touchdown' : l0.kind === 'Recs' ? 'Receptions' : l0.kind + ' yards';
    const isAlt = !!l0.alt;
    const lean = g.sides.reduce((a, b) => (b.edge > a.edge ? b : a));
    // alt ladders: ★ = best EV of his lines; ✓ = likeliest line that is still fairly priced (edge 0+), i.e. most likely to hit at a good price
    const bestEv = isAlt ? g.sides.reduce((a, b) => (b.ev > a.ev ? b : a)) : null;
    const likely = isAlt ? g.sides.filter((x) => x.edge >= 0 && x.p >= 0.5).reduce((a, b) => (!a || b.p > a.p ? b : a), null) : null;
    const cat = g.sides.map((x) => x.cat).find((c) => c) || '';
    const nm = l0.pid && LOGS[l0.pid] ? el('button', 'n namebtn', g.title) : el('span', 'n', g.title);
    if (nm.tagName === 'BUTTON') {
      nm.type = 'button'; nm.title = 'Season game log';
      nm.onclick = () => { const c = g.sides.find((x) => x.id === PS.sel[g.grp]) || g.sides.find((x) => slip.includes(x.id)) || g.sides.reduce((a, b) => (b.edge > a.edge ? b : a));
        const num = Number((c.label.match(/[\d.]+/) || [])[0]);
        showLog(l0.pid, l0.kind === 'TD' ? { kind: 'td' } : l0.kind === 'Game' ? null : { kind: /pass/.test(c.label) ? 'pass' : /rush/.test(c.label) ? 'rush' : /receptions/.test(c.label) ? 'recs' : 'rec', line: l0.kind === 'Milestone' ? num - 0.5 : num, side: l0.kind === 'Milestone' ? 'Over' : c.sl }); };
    }
    const mv = l0.pid && LOGS[l0.pid] && LOGS[l0.pid].move;
    w.append(nm, tx('span', 's', `${kindName} · `, l0.game, `${cat ? ' · ' + cat : ''}${g.flag ? ' · ' + g.flag : ''}${mv ? ` · new team (from ${mv.frm})` : ''}`));
    const inSlip = g.sides.find((x) => slip.includes(x.id));
    const cur = g.sides.find((x) => x.id === PS.sel[g.grp]) || inSlip || (isAlt ? likely || g.sides.filter((x) => x.edge >= -0.03).reduce((a, b) => (!a || b.p > a.p ? b : a), null) || bestEv : lean);
    const box = el('div', 'sidebox');
    const seg = el('div', 'seg sides');
    for (const x of g.sides) {
      const b = el('button', null); b.type = 'button'; b.setAttribute('aria-pressed', x === cur);
      b.append(el('span', null, isAlt || g.sides.length > 1 ? x.sl : 'Yes'), el('small', null, ' ' + fmtOdds(x.price)));
      if (isAlt) {
        if (x === bestEv && g.sides.length > 1) b.append(el('i', 'leanmark', '★'));
        if (x === likely && g.sides.length > 1) b.append(el('i', 'likemark', '✓'));
      } else if (g.sides.length > 1 && x === lean && lean.edge > 0) b.append(el('i', 'leanmark', '★'));
      b.setAttribute('aria-label', `${x.sl} ${fmtOdds(x.price)}${isAlt ? (x === bestEv ? ', best EV' : '') + (x === likely ? ', most likely at a fair price' : '') : x === lean ? ', our lean' : ''}`);
      b.onclick = () => { PS.sel[g.grp] = x.id; renderParlay(); };
      seg.append(b);
    }
    const st = el('span', 'e ' + (cur.edge >= 0 ? 'pos' : 'neg'), `${pct(cur.p)} · edge ${pts(cur.edge)} · EV ${cur.ev > 0 ? '+' : ''}${(cur.ev * 100).toFixed(0)}%${cur.season ? ` · hit ${cur.season} this season` : ''}`);
    box.append(seg, st);
    { const e = el('span', 'lerow'); e.append(LineEdit.btn(cur)); const t = LineEdit.tag(cur); if (t) e.append(t); box.append(e); }
    if (isAlt) {
      box.append(el('span', 'e dim', `${cur.label}: model ${pct(cur.model)}, books ${pct(cur.book_p)} (margin removed)${cur.season ? `, reached it in ${cur.season} games this season` : ''}`));
      const tags = [cur === bestEv && g.sides.length > 1 ? '★ best EV of his alt lines' : '', cur === likely && g.sides.length > 1 ? '✓ most likely to hit at a fair price' : ''].filter(Boolean);
      if (tags.length) box.append(el('span', 'e pos', tags.join(' · ')));
      else if (g.sides.length > 1 && !likely) box.append(el('span', 'e dim', 'None of his lines is fairly priced, so there is no ✓ pick'));
    } else if (g.sides.length > 1 && cur !== lean && lean.edge > 0) box.append(el('span', 'e dim', `Going against our lean (${lean.sl})`));
    if (cur.flag === 'season disagrees') box.append(el('span', 'e warnc', `Caution: hit only ${cur.season} this season`));
    if (cur.flag === 'trend disagrees') {   // Thomas, 2026-11-25: follow the trend with an alt line instead
      const fol = cur.sl === 'Under' ? LEGS.filter((a) => a.alt && a.key === l0.key && !a.flag && a.p >= 0.6 && atBook(a)).sort((a, b) => a.p - b.p)[0] : null;
      box.append(el('span', 'e warnc', `Caution: his last 3 games all went the other way${fol ? `; follow the trend with ${legName(fol)} (${pct1(fol.p)}, ${fmtOdds(fol.offers[BOOK])})` : ''}`));
    }
    // safer alt line for this player's market, when one is fairly priced and likelier than the side shown
    const alt = !l0.alt && l0.kind !== 'Game' && cur.sl === 'Over' && (ALT_BY_KEY[l0.key] || []).find((a) => a.p > cur.p + 0.05);
    if (alt) {
      const ab = el('button', 'lnk althint', `Safer alt: ${alt.label} ${fmtOdds(alt.offers[BOOK])} · ${pct(alt.p)} · ${alt.edge >= 0 ? 'fair price' : `juice costs ${(-alt.edge * 100).toFixed(1)} pts`}${slip.includes(alt.id) ? ' (in slip)' : ''}`); ab.type = 'button';
      ab.onclick = () => { slip = [...slip.filter((i) => LEG[i].key !== alt.key), alt.id]; SS.idx = -1; saveSlip(); renderParlay(); };
      box.append(ab);
    }
    const on = slip.includes(cur.id);
    const b = el('button', 'add' + (on ? ' on' : ''), on ? 'Added' : 'Add'); b.type = 'button'; b.setAttribute('aria-label', (on ? 'Remove ' : 'Add ') + legName(cur));
    b.onclick = () => { slip = on ? slip.filter((i) => i !== cur.id) : [...slip.filter((i) => !g.sides.some((x) => x.id === i)), cur.id]; SS.idx = -1; saveSlip(); renderParlay(); };
    r.append(w, box, b); return r;
  }
  drawList();
  // slip
  const sl = el('section', 'col slip'); const sh = el('div', 'colhead'); sh.append(el('h2', null, 'Your parlay'));
  const acts = el('span', 'acts');
  const SG = sugState();
  if (SS.idx >= 0 && (SS.idx >= SG.slips.length || SG.slips[SS.idx].join() !== slip.join())) SS.idx = -1;
  const loadSug = (i) => { if (!SG.slips.length) { PS.note = `Nothing in ${scopeName()} qualifies for a ${SG.size || ''}-leg suggestion. Skipping is the better bet here.`; renderParlay(); return; }
    SS.idx = (i + SG.slips.length) % SG.slips.length; slip = SG.slips[SS.idx].slice(); PS.price = '';
    PS.note = state.game !== 'all' ? `Same-game legs: ${BOOK} prices same-game parlays itself and usually pays less than the math here. Enter its price to check.` : ''; saveSlip(); renderParlay(); };
  const sug = el('button', 'lnk sugb', SS.idx >= 0 && SG.slips.length > 1 ? 'Shuffle' : `Suggest for ${scopeName()}`); sug.type = 'button';
  sug.onclick = () => { if (SS.idx < 0 || SG.slips.length < 2) return loadSug(0); loadSug(shuffleIdx(SS.idx, SG.slips.length)); };
  const clr = el('button', 'lnk', 'Clear'); clr.type = 'button'; clr.onclick = () => { slip = []; SS.idx = -1; PS.price = ''; PS.note = ''; saveSlip(); renderParlay(); };
  acts.append(sug, clr); sh.append(acts); sl.append(sh);
  {
    const md = el('div', 'sugnav'); md.append(el('b', null, 'Build for'));
    const seg = el('div', 'seg');
    for (const [k, t] of Object.entries(MODE_NAME)) {
      const b = el('button', null, t); b.type = 'button'; b.setAttribute('aria-pressed', PS.mode === k);
      b.onclick = () => { PS.mode = k; try { localStorage.setItem('props-mode', k); } catch (e) {} SS.idx = -1;
        if (k === 'high' || k === 'mix' || (k === 'value' && SS.size > VALUE_MAX)) { SS.size = 2; try { localStorage.setItem('props-legs-v2', 2); } catch (e) {} } const g2 = sugState(); if (g2.slips.length) { SS.idx = 0; slip = g2.slips[0].slice(); PS.price = ''; PS.note = ''; saveSlip(); } renderParlay(); };
      seg.append(b);
    }
    const mk = !PS.kinds.size ? '' : ` Only ${kindsName()} legs (market filter).`;
    md.append(seg, el('span', 'dim sugbest', ({ likely: 'Highest-chance legs that still pay more than they risk on average (edge 1+ pt, 55%+ chance, no flags). Slips of 3+ legs start with alternate lines that are 70%+ likely, cost at most 3 pts of juice and are priced -500 or longer.',
      value: 'Biggest edge first (edge 3+ pts, 55%+ chance), then near-value legs.',
      high: 'Only legs 75%+ to hit, priced -400 or longer, no flags, likeliest first. Up to 3 legs and never filled with weaker legs. Built for hitting, not payout: in past weeks 2-leg slips like these won 18 of 25 at about -180.',
      mix: 'The top 2-leg suggestions of Most likely to hit and Best value together, no leg twice. Both 2-leg sets have made money so far.' }[PS.mode]) + ' Main-line rushing Unders are left out (they have hit 40% when the board said 60%).' + mk));
    sl.append(md);
  }
  {
    // Book switch (Thomas, 2026-11-23): Fanatics by default; DraftKings for bets Fanatics doesn't offer. Reloads, since every leg is re-priced.
    const bk = el('div', 'sugnav'); bk.append(el('b', null, 'Book'));
    const seg = el('div', 'seg');
    for (const b of PBOOKS) {
      const x = el('button', null, `${b} (${bookN[b]})`); x.type = 'button'; x.setAttribute('aria-pressed', BOOK === b);
      if (!bookN[b]) { x.disabled = true; x.title = `${b} prices come with the next NFL board run`; }
      x.onclick = () => { if (b === BOOK) return; try { localStorage.setItem('props-book', b); } catch (e) {} location.reload(); };
      seg.append(x);
    }
    bk.append(seg, el('span', 'dim sugbest', `Suggestions, prices and the betslip link use ${BOOK}. Numbers are how many bets each book offers on this board${BOOK === 'Fanatics' ? '; Fanatics lists fewer props and alt lines, so switch to DraftKings for the rest' : ''}.`));
    sl.append(bk);
  }
  liveTop();   // the slip's games are the Refresh odds default (top of the page)
  if (LEGS.length) {
    const lc = el('div', 'sugnav'); lc.append(el('b', null, 'Legs'));
    const sel = el('select', 'legsel'); sel.setAttribute('aria-label', 'Number of legs');
    for (const k of SUG_SIZES.filter((k) => (PS.mode === 'high' ? k <= HIGH_MAX : PS.mode === 'mix' ? k === 2 : PS.mode === 'value' ? k <= VALUE_MAX : true))) sel.append(new Option((k === 1 ? '1 · straight bet' : `${k} legs`) + (k === SG.best ? ' ★' : '') + (SG.sizes.includes(k) ? '' : ' ⚠'), k));
    sel.value = SG.size;
    sel.onchange = () => { const k = +sel.value; SS.size = k; try { localStorage.setItem('props-legs-v2', k); } catch (e) {} SS.idx = -1; const s2 = slipsFor(k).slips; if (s2.length) { SS.idx = 0; slip = s2[0].slice(); PS.price = ''; PS.note = ''; saveSlip(); } renderParlay(); };
    lc.append(sel, el('span', 'dim sugbest', (SG.best == null ? `No leg meets the usual bar for ${scopeName()}` : SG.best === 1 ? `★ No parlay is worth it for ${scopeName()}: take a straight bet` : `★ ${SG.best} legs: the size that has made money in the record`) + '. ⚠ = needs alt lines or next-best legs.')); sl.append(lc);
    const gn = GG.noteEl('nfl'); if (gn) sl.append(gn);
    const got = SG.slips.length ? SG.slips[0].length : 0, fw = [];
    if (SG.fill >= 4) fw.push(`Only ${nLegs(got)} can go in one slip for ${scopeName()}, so this parlay has ${got}, not ${nLegs(SG.size)}.`);
    else if (SG.fill) fw.push(`Not enough legs meet the usual bar for ${nLegs(SG.size)}, so this parlay is filled with ${fillHow()} (marked ⚠ below)${HAS_ALT ? '' : '. No alt lines are on this board yet'}${SG.fill >= 2 ? ', with more legs from the same game, team or player than usual' : ''}. Expect a lower hit chance and value.`);
    if (fw.length) { const ul = el('ul', 'warns'); ul.style.paddingTop = '8px'; ul.style.paddingBottom = '0'; fw.forEach((x) => ul.append(el('li', 'warn', '⚠ ' + x))); sl.append(ul); }
  }
  if (SG.slips.length) {
    const nav = el('div', 'sugnav');
    const prev = el('button', 'lnk', '‹'); prev.type = 'button'; prev.setAttribute('aria-label', 'Previous suggestion'); prev.onclick = () => loadSug(SS.idx < 0 ? SG.slips.length - 1 : SS.idx - 1);
    const next = el('button', 'lnk', '›'); next.type = 'button'; next.setAttribute('aria-label', 'Next suggestion'); next.onclick = () => loadSug(SS.idx + 1);
    nav.append(prev, el('span', 'suglab', SS.idx >= 0 ? `${SG.size === 1 ? 'Straight bet' : 'Suggestion'} ${SS.idx + 1} of ${SG.slips.length}` : `${SG.slips.length} suggested parlays`), next); sl.append(nav);
  }
  if (SAVED.length || slip.length) {
    const sv = el('div', 'savedrow'); const key = (ids) => ids.slice().sort().join('|');
    if (slip.length) { const sb = el('button', 'lnk', 'Save this slip'); sb.type = 'button';
      sb.onclick = () => { if (!SAVED.some((s) => key(s.legs) === key(slip))) { SAVED.push({ name: SS.idx >= 0 ? `Suggestion ${SS.idx + 1} (${slip.length} legs)` : `My slip ${SAVED.length + 1}`, legs: slip.slice() }); saveSaved(); trackSlip(SAVED[SAVED.length - 1].name); } renderParlay(); }; sv.append(sb); }
    SAVED.forEach((s, i) => { const c = el('button', 'chip', s.name); c.type = 'button'; c.setAttribute('aria-pressed', key(s.legs) === key(slip)); c.onclick = () => { slip = s.legs.slice(); SS.idx = -1; PS.price = ''; saveSlip(); renderParlay(); };
      const x = el('button', 'x', '×'); x.type = 'button'; x.setAttribute('aria-label', 'Delete ' + s.name); x.onclick = () => { SAVED.splice(i, 1); saveSaved(); renderParlay(); };
      const w = el('span', 'savedchip'); w.append(c, x); sv.append(w); });
    sl.append(sv);
  }
  if (PS.note) { const n = el('p', 'note sugnote', PS.note); sl.append(n); }
  if (!slip.length) sl.append(el('div', 'empty', 'Add legs from the list, or pick a game or game window above, choose how many legs, and press Suggest. Use the arrows or Shuffle to flip between suggestions, and Save to keep one. Suggested legs are 55%+ likely and 3+ points better than their ' + BOOK + ' price first, then near-value legs, with no role flags. ★ marks the leg count whose top suggestion grows a bankroll fastest (Kelly growth, each leg\'s chance cut 2 points for model error).'));
  else {
    const m = parlayMath(slip, PS.price && Number(PS.price) && Math.abs(Number(PS.price)) >= 100 ? Number(PS.price) : null);
    const lsx = el('div', 'books slipl');
    const usual = new Set(sugPool(SG.size).map((l) => l.id)), FL = new Set(SS.idx >= 0 && SG.fill ? slip.filter((i) => !usual.has(i)) : []);
    for (const l of m.ls) {
      const r = el('div'); const left = el('span');
      const nm = l.pid && LOGS[l.pid] ? el('button', 'namebtn', legName(l)) : el('b', null, legName(l));
      if (nm.tagName === 'BUTTON') { nm.type = 'button'; nm.title = 'Season game log'; nm.onclick = () => showLog(l.pid, logCtx(l)); }
      left.append(nm, tx('small', null, '', l.game, ` · ${PBOOKS.filter((b) => l.offers[b] != null).map((b) => `${ABBR[b]} ${fmtOdds(l.offers[b])}`).join(' · ')}${LIVE[l.game] && LIVE[l.game].at ? ` · live ${GGLive.ago(LIVE[l.game].at)}` : ''}${l.live ? ` · line moved from ${isSpread(l) && l.live.line0 > 0 ? '+' : ''}${l.live.line0}` : ''}`));
      if (FL.has(l.id)) { const fm = el('small', null, l.alt ? '⚠ Alt line, added to fill the slip' : '⚠ Next-best leg, below the usual bar'); fm.style.color = 'var(--gold)'; left.append(fm); }
      { const t = LineEdit.tag(l); if (t) left.append(t); }
      if (SWAP_OF[l.id]) left.append(el('small', 'dim', `Safer alt for ${SWAP_OF[l.id].label} (${pct(SWAP_OF[l.id].p)}, under 60%)`));
      const right = el('span', 'num ' + (l.ev >= 0 ? 'pos' : 'neg'), `${pct(l.p)} · ${pts(l.edge)} · EV ${l.ev > 0 ? '+' : ''}${(l.ev * 100).toFixed(0)}%`);
      const x = el('button', 'x', '×'); x.type = 'button'; x.setAttribute('aria-label', 'Remove ' + legName(l)); x.onclick = () => { slip = slip.filter((i) => i !== l.id); SS.idx = -1; saveSlip(); renderParlay(); };
      left.append(LineEdit.btn(l));
      if (window.GGAsk && GGAsk.on()) left.append(GGAsk.btn('? Why', () => ({ page: 'nfl', title: legName(l), sub: `Ask why this leg is in the slip. Answers use the numbers on this page.`,
        context: askSlipCtx(SG, slip, FL, l), first: `Why is ${legName(l)} in this slip?`, suggest: [] })));
      if (l.pid && l.kind !== 'Game' && !started(l.game)) { const sw = el('button', 'le-btn swapbtn', '⇄ Swap'); sw.type = 'button'; sw.title = 'Pick another of his lines: alt rungs, Over or Under'; sw.setAttribute('aria-label', 'Swap ' + legName(l)); sw.onclick = () => showSwap(l); left.append(sw); }
      r.append(left, right, x); lsx.append(r);
    }
    sl.append(lsx);
    { const bn = LineEdit.banner(); if (bn) sl.append(bn); }
    // betslip link at the chosen book (slipLink): the slip opens in Fanatics or DraftKings with its legs loaded
    const [href, linked] = slipLink(m.ls.filter((l) => !started(l.game)));
    const dk = el('div', 'dkrow');
    if (href) {
      const a = el('a', 'lnk sugb dkbtn', linked.length === m.ls.length ? `Open in ${BOOK}` : `Open ${linked.length} of ${m.ls.length} legs in ${BOOK}`);
      a.href = href; a.target = '_blank'; a.rel = 'noopener';
      dk.append(a, el('span', 'dim', linked.length === m.ls.length ? `Loads these legs into your ${BOOK} betslip. Sign in, check the prices, and place it.` : `The other legs have no ${BOOK} link (game started, old alt line, not offered there, or none on this pull); add them by hand.`));
    } else dk.append(el('span', 'dim', `No ${BOOK} link for these legs yet: links come with the next odds pull.`));
    sl.append(dk);
    // Share (Thomas, 2026-11-19): a compact card of the slip for a screenshot or a text (board/site/share.js)
    const shr = el('div', 'dkrow'), shb = el('button', 'lnk sugb', 'Share slip'); shb.type = 'button';
    shb.onclick = () => window.shareSlip && window.shareSlip({ title: `NFL · ${m.ls.length === 1 ? 'straight bet' : m.ls.length + '-leg parlay'}`,
      legs: m.ls.map((l) => ({ label: legName(l), sub: l.game, odds: fmtOdds(l.price), tag: [FL.has(l.id) ? '⚠ ' + fillTag(l) : '', LineEdit.shareTag(l)].filter(Boolean).join(' · ') })),
      odds: fmtOdds(amer(m.d)), chance: pct1(m.p), pays: '$' + (GG.unit() * m.d).toFixed(2),
      warn: FL.size ? `⚠ ${fillWords(m.ls.filter((l) => FL.has(l.id)))} added to fill the slip` : '' });
    shr.append(shb, el('span', 'dim', 'A compact card of this slip to screenshot or send to a friend.')); sl.append(shr);
    if (window.GGAsk && GGAsk.on()) {
      const ar = el('div', 'dkrow'), ab = el('button', 'lnk sugb', 'Ask about this slip'); ab.type = 'button';
      ab.onclick = () => GGAsk.open({ page: 'nfl', title: 'Ask about this slip', sub: 'Ask why these legs were picked, what the numbers mean, or how parlays are made here.',
        context: askSlipCtx(SG, slip, FL), suggest: ['Why were these legs picked?', 'Which leg is the riskiest?', SG.best > 1 ? `Why is ${SG.best} legs the ★ size?` : 'How is the ★ size picked?', 'How is the slip chance worked out?'] });
      ar.append(ab, el('span', 'dim', 'Chat with an AI that explains how this slip was built, using the numbers on this page.')); sl.append(ar);
    }
    if (m.book) {
      const pl = el('div', 'placeat'); pl.append(el('b', null, `Place at ${m.book}: ${fmtOdds(amer(m.dBook))}`),
        el('span', null, `Every leg priced at ${m.book}' current number. ${m.book} may boost or trim the payout on its slip; if so, enter what it shows below.`));
      sl.append(pl);
    }
    const pin = el('label', 'pin'); pin.append(document.createTextNode("Your book's parlay price (optional) "));
    const ip = el('input'); ip.type = 'text'; ip.inputMode = 'numeric'; ip.placeholder = fmtOdds(amer(m.dBook)); ip.value = PS.price; ip.setAttribute('aria-label', "Your book's parlay price");
    ip.onchange = (e) => { PS.price = e.target.value.replace(/[^0-9+-]/g, ''); renderParlay(); };
    pin.append(ip); sl.append(pin);
    const simd = m.sim && m.sim.groups.length;   // same-game legs: say it's the simulated chance and what multiplying says
    const st = stats([[pct1(m.p), `chance it hits (about 1 in ${Math.max(1, Math.round(1 / m.p))})${simd ? `, simulated; ${pct1(m.pInd)} if the legs were independent` : ''}`], [fmtOdds(amer(m.d)), PS.price ? 'your price' : m.book ? `payout at ${m.book}` : 'payout (mixed books)'],
      [pct1(m.be), 'break-even chance'], [`${m.ev > 0 ? '+' : ''}${(m.ev * 100).toFixed(0)}%`, 'expected value'], [`$${(GG.unit() * (m.d - 1)).toFixed(0)}`, `profit on a $${GG.unit()} win`], [`${m.ev > 0 ? '+' : '-'}$${Math.abs(GG.unit() * m.ev).toFixed(2)}`, `average result per $${GG.unit()}`]]);
    st.classList.add('pad'); sl.append(st);
    const v = verdict(m, slip.length, warnings(slip));
    const vb = el('div', 'verdict ' + v[0]); vb.append(el('b', null, v[1]), el('span', null, v[2])); sl.append(vb);
    if (m.ls.length > 1) {
      const drops = m.ls.map((l) => ({ l, ev: parlayMath(slip.filter((i) => i !== l.id), null).ev })).sort((a, b) => b.ev - a.ev);
      const evBest = parlayMath(slip, null).ev;
      if (drops[0].ev > evBest + 0.005) { const t = el('p', 'note', `Tip: dropping ${legName(drops[0].l)} raises the EV to ${(drops[0].ev * 100).toFixed(0)}%.`); t.style.padding = '0 14px'; sl.append(t); }
    }
    const wl = el('ul', 'warns');
    { const fa = m.ls.filter((l) => FL.has(l.id) && l.alt), fb = m.ls.filter((l) => FL.has(l.id) && !l.alt);
      if (fa.length) wl.append(el('li', 'warn', `Alt lines, added to reach ${nLegs(SG.size)}: ${fa.map(legName).join(', ')}. Likelier to hit, but they pay less and aren't the board's usual picks.`));
      if (fb.length) wl.append(el('li', 'warn', `Next-best legs, added to reach ${nLegs(SG.size)}: ${fb.map(legName).join(', ')}. They miss the usual bar for ${MODE_NAME[PS.mode]}.`)); }
    for (const [k, t] of warnings(slip)) wl.append(el('li', k, t)); if (wl.children.length) sl.append(wl);
  }
  board.append(pick, sl);
  document.getElementById('foot').textContent = 'Legs are ranked by edge: our chance minus the break-even chance the price implies. EV alone favors long shots, because a small overestimate of a 5% chance turns into a huge EV at +2500; edge in percentage points does not, so it rewards legs that are both likely and underpriced. Each leg\'s chance blends our model with the books\' own chance, 50/50 for normal prices and leaning more on the books for long shots (down to 20% model below about a 12% book chance), since the model is least reliable in the tails. Game lines are blended too, because on past closing lines the spread model showed no edge by itself. Fanatics comes first: each leg is Fanatics\' own number and price, and the parlay is priced at Fanatics; switch the builder\'s Book to DraftKings for bets Fanatics doesn\'t offer (its prop and alt-line menus are thinner). The parlay chance comes from a game simulation: legs from the same game are drawn together 20,000 times with the correlations measured on 2021–25 games (a QB\'s yards and his receivers\' yards rise together, a team that wins big runs more, and so on), so same-game legs that tend to hit together get a higher chance than multiplying them, and legs that work against each other a lower one; each leg keeps its own chance. Legs from different games multiply. On 2024–25 games the simulated chances matched how often same-game parlays hit far better than multiplying (see Backtests). EV uses that book\'s price unless you enter the parlay price your app shows (books sometimes boost or trim parlay payouts). None of these leg types has been graded against real lines yet, so treat the EV as the model\'s opinion, not a promise. Tracking only, not betting advice.';
}
// ---- Simulation tab (reworked 2026-11-24, Thomas: about the game itself): predicted score and how the game played out ----
// GameSim.renderTab plays each game 20,000 times from its DraftKings lines (sim.js score); stat lines are where the
// book's yardage and receptions lines would be a coin flip (our projection's spread), or our median without a line.
function simLines(g) {
  const [aw, hm] = g.split(' @ '), L = { sp: [], tot: [], ml: null }, bp = (l) => (l.book_p ?? l.p);
  for (const l of LEGS) {
    if (l.game !== g || l.kind !== 'Game' || l.alt || bp(l) == null) continue;
    if (/-spread$/.test(l.key)) { const [tm, ln] = String(l.sl).split(' '), x = parseFloat(ln); if (!isFinite(x)) continue; L.sp.push(tm === hm ? { line: x, p: bp(l) } : { line: -x, p: 1 - bp(l) }); }
    else if (/-total$/.test(l.key)) { const x = parseFloat(String(l.label).replace(/^\D+/, '')); if (!isFinite(x)) continue; L.tot.push(/^Over/.test(l.sl) ? { line: x, p: bp(l) } : { line: x, p: 1 - bp(l) }); }
    else if (/-moneyline$/.test(l.key) && l.sl === hm) L.ml = bp(l);
    else if (/-moneyline$/.test(l.key) && l.sl === aw && L.ml == null) L.ml = 1 - bp(l);
  }
  return L;
}
function simBox(g) {
  const med = (y) => { const o = (y.sides || {}).Over, sd = (y.q75 - y.q25) / 1.349; return y.line != null && o && o.mkt != null && sd > 0 ? y.line + sd * GameSim.ndtri(o.mkt) : y.median; };
  const sec = { pass: {}, rush: {}, rec: {} }, ys = (D.yards || []).filter((y) => y.game === g);
  for (const ab of g.split(' @ ')) {
    const t = ys.filter((y) => y.team === ab), by = (m) => t.filter((y) => y.market === m).map((y) => ({ y, v: med(y) })).filter((x) => x.v != null).sort((a, b) => b.v - a.v);
    sec.pass[ab] = by('pass').slice(0, 1).map((x) => ({ name: x.y.name, vals: [Math.round(x.v)] }));
    sec.rush[ab] = by('rush').slice(0, 2).map((x) => ({ name: x.y.name, vals: [Math.round(x.v)] }));
    const recs = Object.fromEntries(by('recs').map((x) => [x.y.pid, x.v]));
    sec.rec[ab] = by('rec').slice(0, 3).map((x) => ({ name: x.y.name, vals: [recs[x.y.pid] == null ? null : Math.max(0, Math.round(recs[x.y.pid])), Math.round(x.v)] }));
  }
  return [{ title: 'Passing', cols: ['Yds'], teams: sec.pass }, { title: 'Rushing', cols: ['Yds'], teams: sec.rush }, { title: 'Receiving', cols: ['Rec', 'Yds'], teams: sec.rec }];
}
function renderSim() {
  document.getElementById('lede').textContent = 'Each game played 20,000 times from its betting lines: the predicted final score, each team\'s chance to win, and how the games ended.';
  for (const id of ['cats', 'games', 'legend']) document.getElementById(id).replaceChildren();
  document.querySelector('.bar').style.display = 'none';
  const board = document.getElementById('board'); board.replaceChildren(); board.className = 'cols';
  if (!(window.GameSim && GameSim.renderTab && GameSim.score)) { board.append(el('div', 'empty', 'The simulation did not load. Refresh the page.')); return; }
  GameSim.renderTab(board, {
    sport: 'nfl', games: [...new Set(LEGS.filter((l) => l.kind === 'Game').map((l) => l.game))], starts: STARTS, lines: simLines, box: simBox,
    foot: 'Scores come from DraftKings\' spread, total and moneyline (no-vig chances), played out 20,000 times with how far real NFL results land from their lines, and each team\'s points land on real football scores (17, 20, 24...) as often as they have since 2018. On 2,390 past games the lines\' favorite won 66%, and a team\'s score was off by about 7 points on average. Stat lines are where DraftKings\' lines would be a coin flip. scripts/score_fit.py; no odds credits.',
  });
  document.getElementById('foot').textContent = 'Chances are not a promise. These are tracking picks, not betting advice.';
}
// Weather tab (Thomas, 2026-12-06): each game's stadium forecast, what it does to the props, and how weather has moved
// totals and props before. The build saves the forecast it priced with (D.wx); on open the page asks Open-Meteo (free,
// no key) for the latest forecast at every outdoor stadium, so the tab stays current between board runs.
const WX_STAT = { pass: 'Passing yds', rec: 'Receiving yds', recs: 'Receptions', rush: 'Rushing yds', td: 'TD chance' };
const WX_LIVE = { at: null, by: null, err: null, busy: false };
const wxCode = (c) => c == null ? null : c >= 95 ? ['⛈️', 'Thunderstorms'] : c >= 85 ? ['🌨️', 'Snow showers'] : c >= 80 ? ['🌦️', 'Rain showers']
  : c >= 71 ? ['❄️', 'Snow'] : c >= 61 ? ['🌧️', 'Rain'] : c >= 51 ? ['🌦️', 'Drizzle'] : c >= 45 ? ['🌫️', 'Fog'] : c >= 3 ? ['☁️', 'Cloudy'] : c >= 1 ? ['⛅', 'Partly cloudy'] : ['☀️', 'Clear'];
// the same multipliers as nflmodel/weather.prop_weather: exp(coef * x) over the backtest effects that cleared the bar
function wxMult(w) {
  const co = ((D.wx || {}).history || {}).coefs || {}, out = {};
  const x = { wind12: Math.max(0, (w.wind || 0) - 12) / 5, rain: Math.min(1, w.rain || 0), cold: Math.max(0, 40 - (w.temp == null ? 70 : w.temp)) / 10 };
  for (const k of Object.keys(WX_STAT)) { let lm = 0; for (const [f, c] of Object.entries(co[k] || {})) if (c.use) lm += c.est * x[f]; out[k] = Math.exp(lm); }
  return out;
}
function wxFetch() {
  const G = (D.wx || {}).games || [], out = G.filter((g) => !g.indoor && g.lat != null && D.starts && D.starts[g.game]);
  if (!out.length || WX_LIVE.busy || WX_LIVE.at) return;
  WX_LIVE.busy = true;
  const q = new URLSearchParams({ latitude: out.map((g) => g.lat).join(','), longitude: out.map((g) => g.lon).join(','),
    hourly: 'temperature_2m,precipitation_probability,precipitation,wind_speed_10m,wind_gusts_10m,weather_code',
    wind_speed_unit: 'mph', temperature_unit: 'fahrenheit', precipitation_unit: 'mm', timezone: 'GMT', forecast_days: '16' });
  fetch('https://api.open-meteo.com/v1/forecast?' + q).then((r) => r.ok ? r.json() : Promise.reject(new Error('HTTP ' + r.status))).then((j) => {
    const arr = Array.isArray(j) ? j : [j], by = {};
    out.forEach((g, i) => {
      const h = (arr[i] || {}).hourly; if (!h) return;
      const ko = new Date(D.starts[g.game]); ko.setUTCMinutes(0, 0, 0);
      const idx = h.time.map((t, k) => [new Date(t + 'Z'), k]).filter(([t]) => t >= ko && t - ko < 3 * 3600e3).map(([, k]) => k);
      if (!idx.length) return;
      const avg = (a) => idx.reduce((s, k) => s + (a[k] || 0), 0) / idx.length, mx = (a) => Math.max(...idx.map((k) => a[k] ?? -1));
      by[g.game] = { wind: avg(h.wind_speed_10m), gust: mx(h.wind_gusts_10m), temp: avg(h.temperature_2m), pop: mx(h.precipitation_probability),
        rain: Math.min(1, idx.reduce((s, k) => s + (h.precipitation[k] || 0), 0)), code: mx(h.weather_code) };
    });
    WX_LIVE.by = by; WX_LIVE.at = new Date();
  }).catch((e) => { WX_LIVE.err = String(e.message || e); WX_LIVE.at = new Date(); }).finally(() => { WX_LIVE.busy = false; if (state.tab === 'wx') render(); });
}
function wxTips(g, w, H) {
  const tips = [], T = (H && H.totals) || [], row = (pre) => T.find((t) => t.label.startsWith(pre));
  const tot = (r) => r && r.n ? `in ${r.n} such games since ${H.seasons.slice(0, 4)} the total went Under ${r.under}% of the time (${r.vs_total > 0 ? '+' : ''}${r.vs_total} points vs the closing total)` : '';
  const Tot = (r) => tot(r).replace(/^./, (c) => c.toUpperCase());
  if (g.indoor) {
    const r = row('Indoors'); tips.push(`${g.roof === 'closed' ? 'Roof closed' : 'Dome'}: weather can't touch this one, and the model makes no weather change.${r ? ` Indoors, ${tot(r)}.` : ''}`);
    return tips;
  }
  if (g.roof === 'open') tips.push('Retractable roof, listed open. The team decides on game day; if it closes, ignore the weather here.');
  if (w.wind == null) { tips.push('No forecast yet: Open-Meteo forecasts about 2 weeks out. Check back closer to kickoff.'); return tips; }
  const wind = w.wind, gust = w.gust;
  if (wind >= 20) tips.push(`Very strong wind (${wind.toFixed(0)} mph). Only ${(row('Wind 20') || {}).n || 'a few dozen'} games in the sample, so the totals record is mixed, but passing and long kicks get hard. The model cuts receptions ${Math.round((1 - (w.m.recs || 1)) * 100)}% and skips Over game totals.`);
  else if (wind >= 15) tips.push(`Strong wind (${wind.toFixed(0)} mph). ${Tot(row('Wind 15'))}. The model trims receptions and won't pick an Over game total at 12+ mph.`);
  else if (wind >= 10) tips.push(`Breezy (${wind.toFixed(0)} mph). ${Tot(row('Wind 10'))}.${wind >= 12 ? ' At 12+ mph the model skips Over game totals and trims catches a little.' : ''}`);
  else tips.push(`Light wind (${wind.toFixed(0)} mph), not a factor.`);
  if (gust != null && gust >= 25) tips.push(`Gusts up to ${gust.toFixed(0)} mph: long field goals and deep throws get riskier than the average wind says.`);
  const rainy = (w.rain || 0) >= 0.5 || (w.pop || 0) >= 60;
  if (rainy) {
    const r = row('Rain');
    tips.push(`Rain likely${w.pop != null ? ` (${w.pop.toFixed(0)}% chance)` : ''}. In past rain games passing yards, receiving yards and touchdowns all came in under what the props models expected, so the model cuts those (rushing yards came in a bit low too, but not clearly enough to use).${r && r.n ? ` ${Tot(r)}.` : ''}`);
  } else if ((w.pop || 0) >= 30) tips.push(`Some chance of rain (${w.pop.toFixed(0)}%). The model only counts rain that's forecast to actually fall in the 3 hours from kickoff.`);
  if (w.code != null && w.code >= 71 && w.code < 80 || w.code === 85 || w.code === 86) tips.push('Snow in the forecast. There are too few snow games to test on their own; the model treats them through its rain and cold effects.');
  if (w.temp != null && w.temp < 40) tips.push(`Cold (${w.temp.toFixed(0)}°F). In past cold games passing and receiving yards ran lower and rushing yards higher than expected, so the model shifts toward the run.${w.temp < 20 ? ` Below 20°F, ${tot(row('Below 20'))}.` : ''}`);
  return tips;
}
function renderWeather() {
  const X = D.wx || {}, H = X.history, G = (X.games || []).filter((g) => !D.starts || !D.starts[g.game] || new Date(D.starts[g.game]) > Date.now() - 4 * 3600e3);   // finished games drop off
  wxFetch();
  document.getElementById('lede').textContent = 'The forecast at each stadium for the 3 hours from kickoff, what it does to the props, and how weather has moved games before. Domes and closed roofs are marked.';
  for (const id of ['cats', 'games', 'legend']) document.getElementById(id).replaceChildren();
  document.querySelector('.bar').style.display = 'none';
  const board = document.getElementById('board'); board.replaceChildren(); board.className = 'cols wxboard';
  // how weather moves the model (Thomas asked whether props take rain into account)
  const how = el('section', 'wxhow');
  how.append(el('h3', null, 'How weather changes the props'));
  const ul = el('ul');
  const co = (H && H.coefs) || {}, eff = (f) => Object.entries(co).filter(([, c]) => c[f] && c[f].use).map(([k, c]) => `${WX_STAT[k].replace(' yds', ' yards').replace('TD', 'touchdown').toLowerCase()} ${c[f].est < 0 ? '−' : '+'}${Math.abs((Math.exp(c[f].est) - 1) * 100).toFixed(1)}%`);
  const left = (f) => Object.keys(WX_STAT).filter((k) => !(co[k] && co[k][f] && co[k][f].use)).map((k) => WX_STAT[k].replace(' yds', ' yards').toLowerCase());
  for (const t of [`Rain in the 3 hours from kickoff: ${eff('rain').join(', ')}. ${left('rain').join(' and ').replace(/^./, (c) => c.toUpperCase())} are not changed by rain.`,
    `Wind over 12 mph, for every 5 mph more: ${eff('wind12').join(', ')}. No Over game totals are picked at 12+ mph.`,
    `Cold under 40°F, for every 10°F colder: ${eff('cold').join(', ')}.`,
    'Domes and closed roofs: no change.']) ul.append(el('li', null, t));
  how.append(ul, el('p', 'note', 'Each effect comes from 2023-2026 games: actual stats against what the models expected, by game-time weather. Only effects that held up in testing (90% range clear of zero) are used. The projections are scaled, then the chances against each line are worked out again.'));
  board.append(how);
  // live status
  const live = WX_LIVE.by, st = el('p', 'note wxstat');
  st.textContent = WX_LIVE.busy || !WX_LIVE.at ? 'Getting the latest forecast…' : live ? `Latest forecast from Open-Meteo, checked ${WX_LIVE.at.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}. Props were priced with the forecast as of the last board run.`
    : `Couldn't reach Open-Meteo just now (${WX_LIVE.err}); showing the forecast saved ${X.taken || 'at the last board run'}.`;
  board.append(st);
  const stale = G.filter((g) => !g.indoor && g.mult && Object.values(g.mult).some((m) => Math.abs(m - 1) >= 0.01) && !Object.keys(g.applied || {}).length);
  if (stale.length) board.append(el('p', 'wxwarn', `Heads up: the props for ${stale.map((g) => g.game).join(', ')} were priced before a forecast came in, so they don't include the weather change shown below.`));
  const list = el('div', 'wxlist');
  for (const g of G) {
    const saved = { wind: g.wind, gust: g.gust, temp: g.temp, pop: g.pop, rain: g.rain, code: g.code };
    const lv = live && live[g.game], w = { ...(lv || saved) }; w.m = g.indoor ? {} : lv ? wxMult(lv) : (g.mult || {});
    const c = el('article', 'wxcard' + (g.indoor ? ' indoor' : ''));
    const mid = `${DAY[g.weekday] || g.weekday} ${clock(g.time)}`;
    if (window.GGT) c.append(GGT.mu('nfl', g.game.split(' @ ')[0], g.game.split(' @ ')[1], { mid: [DAY[g.weekday] || g.weekday, clock(g.time)] })); else c.append(el('h3', null, `${g.game} · ${mid}`));
    const sub = el('div', 'wxsub');
    sub.append(el('span', null, g.stadium || ''), el('span', 'wxroof' + (g.indoor ? ' in' : g.roof === 'open' ? ' rt' : ''), g.indoor ? (g.roof === 'closed' ? 'Roof closed' : 'Dome') : g.roof === 'open' ? 'Retractable, open' : 'Open air'));
    if (g.surface) sub.append(el('span', null, /turf/i.test(g.surface) ? 'Turf' : /grass/i.test(g.surface) ? 'Grass' : g.surface));
    c.append(sub);
    if (!g.indoor) {
      const now = el('div', 'wxnow');
      if (w.wind == null) now.append(el('span', 'wxbig', '—'), el('span', 'note', 'No forecast yet'));
      else {
        const ic = wxCode(w.code);
        now.append(el('span', 'wxicon', ic ? ic[0] : '🌡️'), el('span', 'wxbig', `${w.temp.toFixed(0)}°F`));
        const facts = el('div', 'wxfacts');
        facts.append(el('span', null, ic ? ic[1] : ''), el('span', null, `Wind ${w.wind.toFixed(0)} mph${w.gust != null ? `, gusts ${w.gust.toFixed(0)}` : ''}`),
          el('span', null, w.pop != null ? `Rain chance ${w.pop.toFixed(0)}%` : (w.rain || 0) >= 0.2 ? 'Rain' : 'Dry'));
        now.append(facts);
      }
      c.append(now);
      const adj = Object.entries(w.m || {}).filter(([, m]) => Math.abs(m - 1) >= 0.01);
      const chips = el('div', 'wxchips');
      if (adj.length) for (const [k, m] of adj) chips.append(el('span', 'wxchip ' + (m < 1 ? 'dn' : 'up'), `${WX_STAT[k]} ${m < 1 ? '−' : '+'}${Math.abs((m - 1) * 100).toFixed(0)}%`));
      else if (w.wind != null) chips.append(el('span', 'wxchip', 'No prop change'));
      c.append(chips);
    }
    const tl = el('ul', 'wxtips'); for (const t of wxTips(g, w, H)) tl.append(el('li', null, t)); c.append(tl);
    // the board's suggested props in this game that weather leans on
    if (!g.indoor) {
      const hits = (D.yards || []).filter((p) => p.game === g.game && (p.cat || p.ev >= 0.05) && Math.abs((w.m[p.market] || 1) - 1) >= 0.01).sort((a, b) => b.ev - a.ev);
      if (hits.length) {
        const pl = el('div', 'wxprops'); pl.append(el('div', 'k', 'Board leans the weather touches'));
        for (const p of hits.filter((p, i, a) => a.findIndex((q) => q.pid === p.pid) === i).slice(0, 4)) {
          const m = w.m[p.market], helps = (m < 1) === (p.lean === 'Under');
          const r = el('div', 'wxprop');
          r.append(el('span', null, `${p.name} ${p.lean} ${p.line} ${WX_STAT[p.market].toLowerCase()}`), el('span', 'pill ' + (helps ? 'likely' : 'check'), helps ? 'Weather helps' : 'Weather against'));
          pl.append(r);
        }
        c.append(pl);
      }
      if (Object.keys(g.applied || {}).length) c.append(el('p', 'note', 'Priced with: ' + Object.entries(g.applied).map(([k, m]) => `${WX_STAT[k] || k} ${m < 1 ? '−' : '+'}${Math.abs((m - 1) * 100).toFixed(0)}%`).join(', ') + '.'));
    }
    list.append(c);
  }
  board.append(list);
  if (H && H.totals) {
    const sec = el('section', 'wxhist'); sec.append(el('h3', null, `Game totals by weather, ${H.seasons}`));
    const tw = el('div', 'tablewrap'), t = el('table'); t.innerHTML = '<thead><tr><th>Weather</th><th>Games</th><th>Under</th><th>Pts vs total</th></tr></thead>';
    const tb = el('tbody');
    for (const r of H.totals) { const tr = el('tr'); tr.append(el('td', null, r.label), el('td', null, r.n), el('td', null, r.under == null ? '—' : r.under + '%'), el('td', null, r.vs_total == null ? '—' : (r.vs_total > 0 ? '+' : '') + r.vs_total)); tb.append(tr); }
    t.append(tb); tw.append(t); sec.append(tw, el('p', 'note', 'Points against the closing total, pushes left out. Wind and temperature are game-time readings; rain is 1+ mm in the 3 hours from kickoff (Open-Meteo archive). The Under needs about 52.4% to beat -110 juice.'));
    board.append(sec);
  }
  document.getElementById('foot').textContent = 'Forecasts from Open-Meteo (free). Forecasts change, most of all for rain more than a day or two out. These are tracking notes, not betting advice.';
}
// Parlays section (Thomas, 2026-12-19, test site): only the site's own suggested slips, one card per game window, plus the
// best combination across windows. Legs come from the builder's "Most likely to hit" rules (buildSlips, usual rules only,
// never filled with next-best legs), so the slips here are the same kind the record already grades.
const SWIN = [
  ['thu', 'Thursday night', (g) => g.weekday === 'Thursday'],
  ['fri', 'Friday', (g) => g.weekday === 'Friday'],
  ['sat', 'Saturday', (g) => g.weekday === 'Saturday'],
  ['early', 'Sunday early', (g) => g.weekday === 'Sunday' && +g.time.split(':')[0] < 15],
  ['late', 'Sunday afternoon', (g) => g.weekday === 'Sunday' && +g.time.split(':')[0] >= 15 && +g.time.split(':')[0] < 19],
  ['snf', 'Sunday night', (g) => g.weekday === 'Sunday' && +g.time.split(':')[0] >= 19],
  ['sun', 'All of Sunday', (g) => g.weekday === 'Sunday'],
  ['mnf', 'Monday night', (g) => g.weekday === 'Monday'],
];
const SUG_N = [2, 3, 4];
const SGS = {};   // card -> leg count shown
function withScope(gs, fn) {
  const o = [new Set(state.picked), state.game, new Set(PS.kinds)];
  setPicked(gs); PS.kinds.clear();   // suggestions use every market, whatever the builder's market filter says
  try { return fn(); } finally { state.picked = o[0]; state.game = o[1]; PS.kinds = o[2]; }
}
// every game of the week for the Parlays tab, with games that had no touchdown props when the board was built (a Thursday game
// whose props came later, through Refresh odds) placed from their kickoff time
const SGAMES = games.concat(Object.entries(D.starts || {}).filter(([g, t]) => t && !games.some((x) => x.game === g)).map(([game, t]) => {
  const f = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'long', hour: 'numeric', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(t));
  const v = (k) => (f.find((x) => x.type === k) || {}).value || '';
  return { game, weekday: v('weekday'), time: `${v('hour').padStart(2, '0')}:${v('minute')}` };
})).sort((a, b) => Date.parse((D.starts || {})[a.game] || 0) - Date.parse((D.starts || {})[b.game] || 0));
const whenOf = (gs) => {
  const g = SGAMES.filter((x) => gs.includes(x.game)), ts = [...new Set(g.map((x) => `${DAY[x.weekday] || x.weekday} ${clock(x.time)}`))];
  return `${g.length} game${g.length === 1 ? '' : 's'} · ${ts.length > 2 ? ts[0] + ' – ' + ts[ts.length - 1] : ts.join(', ')} ET`;
};
function sugCard(title, sub, opts, key, best) {
  const c = el('section', 'sgcard' + (best ? ' best' : ''));
  const h = el('div', 'sghead'); h.append(el('h3', null, title), el('span', 'when', sub)); c.append(h);
  if (typeof opts === 'string') { c.append(el('p', 'sgempty', opts)); return c; }
  const ns = Object.keys(opts).map(Number);
  if (!(SGS[key] in opts)) SGS[key] = ns[0];
  if (ns.length > 1) {
    const sz = el('div', 'sgsize'); sz.setAttribute('aria-label', 'Number of legs');
    for (const n of ns) { const b = el('button', null, `${n} legs`); b.type = 'button'; b.setAttribute('aria-pressed', SGS[key] === n); b.onclick = () => { SGS[key] = n; renderSuggest(); }; sz.append(b); }
    c.append(sz);
  }
  // each size can carry up to 3 options that share no leg, player or game winner (Thomas, 2026-12-20)
  const all = opts[SGS[key]], list = Array.isArray(all[0]) ? all : [all];
  if (list.length === 1) { c.append(sugOpt(list[0], 0, 1)); return c; }
  // options sit side by side: swipe left/right (or tap the dots) instead of a stack (Thomas, 2026-12-20). The row loops:
  // a copy of the last option sits before the first and a copy of the first after the last; landing on a copy jumps
  // to the real one without animation, so a swipe never stops at either end.
  const N = list.length, row = el('div', 'sgopts'), dots = el('div', 'sgdots');
  row.append(sugOpt(list[N - 1], N, N));
  list.forEach((ids, i) => row.append(sugOpt(ids, i + 1, N)));
  row.append(sugOpt(list[0], 1, N));
  const W = () => Math.max(1, row.clientWidth + 14);   // slide width + the 14px gap
  const go = (k, smooth) => row.scrollTo({ left: k * W(), behavior: smooth ? 'smooth' : 'instant' });
  const mark = (i) => [...dots.children].forEach((d, j) => d.setAttribute('aria-current', j === i));
  list.forEach((_, i) => {
    const d = el('button'); d.type = 'button'; d.setAttribute('aria-label', `Option ${i + 1}`); d.setAttribute('aria-current', i === 0);
    d.onclick = () => go(i + 1, true); dots.append(d);
  });
  let t = null;
  const settle = () => {
    const k = Math.round(row.scrollLeft / W());
    if (k === 0) go(N, false); else if (k === N + 1) go(1, false);
    mark(((k - 1) % N + N) % N);
  };
  row.addEventListener('scroll', () => {
    mark(((Math.round(row.scrollLeft / W()) - 1) % N + N) % N);
    clearTimeout(t); t = setTimeout(settle, 140);
  }, { passive: true });
  if ('onscrollend' in window) row.addEventListener('scrollend', () => { clearTimeout(t); settle(); });
  // start on option 1 once the card is on the page (and again if the screen turns)
  requestAnimationFrame(() => go(1, false));
  new ResizeObserver(() => { const k = Math.round(row.scrollLeft / W()); if (!k) go(1, false); }).observe(row);
  c.append(row, dots);
  return c;
}
function sugOpt(ids, no, of) {
  const c = el('div', 'sgopt');
  if (no) c.append(el('div', 'sgoptno', `Option ${no} of ${of} · swipe for more`));
  const m = parlayMath(ids), ls = m.ls;
  const ul = el('ul', 'sglegs');
  for (const l of ls) {
    const g = games.find((x) => x.game === l.game), li = el('li'), lg = el('div', 'lg');
    // tap a player's name for his stats card, same as everywhere else on the board
    const nm = l.pid && LOGS[l.pid] ? el('button', 'namebtn', legName(l)) : el('b', null, legName(l));
    if (nm.tagName === 'BUTTON') { nm.type = 'button'; nm.title = 'Player stats'; nm.onclick = () => showLog(l.pid, logCtx(l)); }
    lg.append(nm, el('small', null, `${l.game}${g ? ` · ${DAY[g.weekday] || g.weekday} ${clock(g.time)}` : ''}`));
    const pr = m.book && l.offers[m.book] != null ? l.offers[m.book] : l.price;
    li.append(lg, el('span', 'ch', pct(l.p)), el('span', 'pr', fmtOdds(pr))); ul.append(li);
  }
  c.append(ul);
  const sum = el('div', 'sgsum');
  for (const [k, v] of [['Chance', pct1(m.p)], ['Price', fmtOdds(amer(m.d))], ['$10 pays', '$' + (10 * m.d).toFixed(2)]]) { const d = el('div'); d.append(el('span', null, k), el('b', null, v)); sum.append(d); }
  c.append(sum);
  const sg = new Set(), dup = ls.some((l) => sg.has(l.game) || !sg.add(l.game));
  c.append(el('p', 'sgnote', `${m.book ? `Priced at ${m.book}` : 'No one book has every leg'}${dup ? `. Same-game legs: ${m.book || BOOK} prices same-game parlays its own way, so its app will show a different payout` : ''}.`));
  const acts = el('div', 'sgacts');
  const [url, xs] = slipLink(ls);
  if (url && xs.length === ls.length) { const a = el('a', null, `Open in ${BOOK}`); a.href = url; a.target = '_blank'; a.rel = 'noopener'; acts.append(a); }
  const ed = el('button', null, 'Edit in builder'); ed.type = 'button';
  ed.onclick = () => { slip = ids.slice(); saveSlip(); setTop('research'); state.tab = 'parlay'; render(); window.scrollTo({ top: 0 }); };
  acts.append(ed); c.append(acts);
  return c;
}
// Refresh odds re-picks the Parlays tab (Thomas, 2026-12-24: "Why doesn't the refresh also rebuild the parlays"). A window
// with a game whose odds were refreshed after the board was built (D.sugAt) is re-picked here with the builder's "Most likely
// to hit" rules, the ones the board run uses (nflmodel/winrec.py), at the new prices and with any legs the refresh added. The
// touchdown parlay and best combo are re-picked too; other windows keep the board's slips. Right after a refresh made in this
// browser at Fanatics, the re-picked slips go to the live-odds Worker, and the next board or grading run saves them as a log
// (livecache.sug_logs), so the Model record grades what the page showed after the refresh.
let SUG_LIVE;
function liveSug() {
  if (SUG_LIVE !== undefined) return SUG_LIVE;
  SUG_LIVE = null;
  if (!D.sug) return null;
  const built = D.sugAt ? Date.parse(D.sugAt) : 0, tOf = (a) => (typeof a === 'number' ? a : Date.parse(a)) || 0;
  const fresh = new Set(Object.keys(LIVE).filter((g) => LIVE[g].at && LIVE[g].books.length && tOf(LIVE[g].at) > built && !started(g)));
  if (!fresh.size) return null;
  const out = {}, tops = [], rep = [];
  const legOut = (l) => ({ id: l.id, label: l.kind === 'Game' || !l.who ? l.label : `${l.who} ${l.label}`, game: l.game,
    price: Math.round(l.offers[BOOK] != null ? l.offers[BOOK] : l.price), p: Math.round(l.p * 1e4) / 1e4 });
  const slipOut = (ids) => [ids.map((i) => legOut(LEG[i])), Math.round(parlayMath(ids).p * 1e4) / 1e4];
  const put = (m, n, xs) => { if (!xs.length) return; const k = String(n), ys = xs.map(slipOut);
    m.slips[k] = ys[0][0]; m.sp[k] = ys[0][1]; m.opts[k] = ys.map((y) => y[0]); m.osp[k] = ys.map((y) => y[1]); };
  WIN_SHORT = true;
  try { withMode('likely', () => {
    for (const [k, name, f] of SWIN) {
      const gs = SGAMES.filter(f).map((g) => g.game).filter((g) => !started(g));
      if (!gs.length) continue;
      const re = gs.some((g) => fresh.has(g));
      withScope(gs, () => {
        if (re) {
          const m = { slips: {}, sp: {}, opts: {}, osp: {} };
          for (const n of SUG_N) put(m, n, buildSlips(n, 3, 0));
          if (Object.keys(m.slips).length) out[k] = m;
          rep.push(name);
        } else if (D.sug[k]) out[k] = D.sug[k];
        if (k !== 'sun') { const t = buildSlips(1, 1, 0)[0]; if (t) tops.push({ k, id: t[0] }); }
      });
    }
  }); } finally { WIN_SHORT = false; }
  if (!rep.length) return null;
  for (const k of Object.keys(D.sug)) if (k.startsWith('gm:') && !(k in out)) out[k] = D.sug[k];   // game parlays stay as built
  // best combo: the likeliest leg of each window (not "all of Sunday"), the mix with the best chance that still pays even money
  let best = null;
  for (let mask = 1; mask < 1 << tops.length; mask++) {
    const pick = tops.filter((_, i) => mask & (1 << i)); if (pick.length < 2) continue;
    const ids = pick.map((x) => x.id), d = ids.reduce((a, i) => a * dec(LEG[i].offers[BOOK] != null ? LEG[i].offers[BOOK] : LEG[i].price), 1);
    const p = ids.reduce((a, i) => a * LEG[i].p, 1), score = d >= 2 ? 10 + p : p * d;
    if (!best || score > best.score) best = { score, ids, wins: pick.map((x) => x.k) };
  }
  if (best) { const ls = best.ids.map((i) => legOut(LEG[i])), n = String(ls.length);
    out.combo = { slips: { [n]: ls }, sp: { [n]: Math.round(ls.reduce((a, l) => a * l.p, 1) * 1e4) / 1e4 }, wins: best.wins }; }
  // touchdown parlay: the likeliest anytime scorer (-140 or shorter) of each game not started, no flagged roles; option 2 = the next likeliest
  const seen = new Set(), one = LEGS.filter((l) => l.kind === 'TD' && !l.flag && l.offers[BOOK] != null && l.offers[BOOK] <= WIN_MAX_PRICE && !started(l.game)).sort((a, b) => b.p - a.p)
    .filter((l) => !seen.has(l.game) && seen.add(l.game));
  const td = { slips: {}, sp: {}, opts: {}, osp: {} };
  for (const n of [2]) {   // 2 legs only (winrec.TD_SIZES): 3- and 4-leg TD parlays went 0-28
    const xs = []; for (let i = 0; i < 3 && one.length >= (i + 1) * n; i++) xs.push(one.slice(i * n, (i + 1) * n));
    if (!xs.length) continue;
    const ys = xs.map((s) => [s.map(legOut), Math.round(s.reduce((a, l) => a * l.p, 1) * 1e4) / 1e4]), k = String(n);
    td.slips[k] = ys[0][0]; td.sp[k] = ys[0][1]; td.opts[k] = ys.map((y) => y[0]); td.osp[k] = ys.map((y) => y[1]);
  }
  if (Object.keys(td.slips).length) out.td = td;
  const at = Math.max(...[...fresh].map((g) => tOf(LIVE[g].at)));
  return (SUG_LIVE = { sug: out, rep, games: [...fresh], at });
}
function renderSuggest() {
  document.getElementById('lede').textContent = `Suggested parlays for each window of week ${D.week}, built from the likeliest bets that are still fairly priced.`;
  document.querySelector('.bar').style.display = 'none';
  const board = document.getElementById('board'); board.replaceChildren(); board.className = 'sgwrap';
  const grid = el('div', 'sggrid'), box = el('div', 'sgwrap');
  const ok = (ids) => ids.every((id) => LEG[id]);
  if (D.sug) {   // built by the board run (nflmodel/winrec.py): exactly the slips the Model record logs and grades
    const LS = liveSug();   // windows re-picked after a Refresh odds
    if (LS) box.append(el('p', 'sgnote sglive', `Re-picked with the odds refreshed ${GGLive.ago(LS.at)}: ${LS.rep.join(', ')}, plus the touchdown parlay and best combo. Other windows are from the board built ${D.yardsTaken || D.taken}.`));
    const S = LS ? LS.sug : D.sug, opts = (m) => { const o = {}; for (const [n, ls] of Object.entries((m && m.slips) || {})) { const xs = ((m.opts && m.opts[n]) || [ls]).map((s) => s.map((L) => L.id)).filter(ok); if (xs.length) o[n] = xs; } return Object.keys(o).length ? o : null; };
    const WN = Object.fromEntries(SWIN.map(([k, name]) => [k, name]));
    // Live now: slips logged for windows that have kicked off, each leg with its live progress bar (sugwin.js, Thomas 2026-12-30)
    const RW = D.record && D.record.win;
    const act = RW && window.GGW && GGW.activeInto ? GGW.activeInto(box, { sport: 'nfl', book: BOOK, leg: () => null, rerender: renderSuggest,
      active: { slips: RW.slips, pending: D.record.pending, started, names: Object.assign({ td: 'Touchdown parlay', combo: 'Best combo across windows' }, WN, RW.names || {}) } }) : null;
    const c = opts(S.combo); if (c) box.append(sugCard('Best combo across windows', (S.combo.wins || []).map((k) => WN[k] || k).join(' + '), c, 'combo', true));
    const td = opts(S.td); if (td) box.append(sugCard('Touchdown parlay', 'Whole week · likeliest scorer from each game', td, 'td', true));
    // Game parlays (Thomas, 2027-01-02: "parlays for each day/game"): every game not started gets its own 2- and 3-leg slips,
    // the legs with the best joint chance that still pay about -110 (2 legs) or +160 (3 legs) (nflmodel/winrec.py, parlays.game_slips)
    const gk = SGAMES.filter((g) => !started(g.game) && opts(S['gm:' + g.game])).sort((a, b) => (Date.parse(D.starts[a.game]) || 0) - (Date.parse(D.starts[b.game]) || 0));
    if (gk.length) {
      box.append(el('h3', 'sgsec', 'Each game'));
      const gg = el('div', 'sggrid');
      for (const g of gk) gg.append(sugCard(g.game, whenOf([g.game]), opts(S['gm:' + g.game]), 'gm:' + g.game));
      box.append(gg);
      box.append(el('h3', 'sgsec', 'Time windows'));
    }
    for (const [k, name, f] of SWIN) {
      const gs = SGAMES.filter(f).map((g) => g.game);
      if (!gs.length) continue;
      const o = opts(S[k]);
      const why = () => {   // an empty window: no props yet, or too few bets that clear the bar for a slip
        if (gs.every(started)) return 'All games in this window have kicked off.';
        const open = gs.filter((g) => !started(g)), props = LEGS.some((l) => open.includes(l.game) && l.kind !== 'Game');
        const n = withMode('likely', () => withScope(open, () => sugPool(2).length));
        if (!props) return 'No legs fit yet. Props may not be posted for these games.';
        return `${n ? `Only ${n} bet${n === 1 ? '' : 's'}` : 'No bet'} in this window ${n === 1 ? 'clears' : 'clear'} the bar (55%+ to hit and fairly priced at ${BOOK}), not enough for a slip. The books price most of these props richer than the model does. Build your own has every leg.`;
      };
      if (!o && gs.every(started) && act && act._keys.includes(k)) continue;   // its slips are in Live now
      grid.append(sugCard(name, whenOf(gs), o || why(), k));
    }
  } else {   // older page data: build in the browser with the same rules
    const tops = [];
    withMode('likely', () => {
      for (const [k, name, f] of SWIN) {
        const gs = games.filter(f).map((g) => g.game);
        if (!gs.length) continue;
        const sub = whenOf(gs);
        if (gs.every(started)) { grid.append(sugCard(name, sub, 'All games in this window have kicked off.', k)); continue; }
        const opts = {};
        withScope(gs, () => {
          for (const n of SUG_N) { const s = buildSlips(n, 3, 0); if (s.length) opts[n] = s; }
          if (k !== 'sun') { const t = buildSlips(1, 1, 0)[0]; if (t) tops.push({ k, name, id: t[0] }); }
        });
        grid.append(sugCard(name, sub, Object.keys(opts).length ? opts : 'No legs fit yet. Props may not be posted for these games.', k));
      }
    });
    let best = null;
    const n = tops.length;
    for (let mask = 1; mask < 1 << n; mask++) {
      const pick = tops.filter((_, i) => mask & (1 << i)); if (pick.length < 2) continue;
      const m = parlayMath(pick.map((x) => x.id)); if (!m.book) continue;
      const even = amer(m.d) >= 100, score = even ? 10 + m.p : m.p * m.d;
      if (!best || score > best.score) best = { score, pick, even };
    }
    if (best) box.append(sugCard('Best combo across windows', best.pick.map((x) => x.name).join(' + '), { [best.pick.length]: best.pick.map((x) => x.id) }, 'combo', true));
  }
  box.append(grid);
  board.append(box);
  document.getElementById('foot').textContent = `Best combo takes the likeliest leg from each window and picks the mix with the best chance that still pays at least even money. The touchdown parlay takes the likeliest anytime scorer from each game. Model record grades these same slips (Parlays tab section), each window from the last board saved before its first kickoff. Chances come from the same model and game simulation as the parlay builder; prices are ${BOOK}'s (change your book in Build your own or My settings). Odds taken ${D.yardsTaken || D.taken}. Check injury news and current prices before betting. These are tracking picks, not betting advice.`;
}
function render() {
  const shown = (on) => { for (const id of ['cats', 'games', 'legend']) { const e = document.getElementById(id), w = e.parentElement.classList.contains('gd') ? e.parentElement : e; w.style.display = on ? '' : 'none'; } };
  const np = document.querySelector('.wrap > header .nextpull'); if (np) document.getElementById('subtabs').after(np);   // tabs first, then the Next pull card
  if (state.top === 'parlays') { liveTop(); renderTabs(); shown(false); renderSuggest(); return; }
  shown(true);
  if (state.tab !== 'parlay') liveTop();   // renderParlay draws it itself
  if (state.tab === 'test') { renderTabs(); renderTest(); return; }
  if (state.tab === 'record') { renderTabs(); renderRecord(); return; }
  if (state.tab === 'parlay') { renderTabs(); renderParlay(); return; }
  if (state.tab === 'sim') { renderTabs(); renderSim(); return; }
  if (state.tab === 'wx') { renderTabs(); renderWeather(); return; }
  document.querySelector('.bar').style.display = '';
  const cf = CONF[state.tab];
  document.getElementById('lede').textContent = cf.lede;
  document.getElementById('legend').innerHTML = state.tab === 'td' ? cf.legend : state.tab === 'ms' ? MS_LEGEND : YARDS_LEGEND;
  document.getElementById('foot').textContent = (state.tab === 'td' ? cf.foot : state.tab === 'ms' ? MS_FOOT : state.tab === 'pass' ? PASS_FOOT : state.tab === 'recs' ? RECS_FOOT : YARDS_FOOT) + ` Odds are from The Odds API, taken ${state.tab === 'td' ? D.taken : state.tab === 'ms' ? (D.altTaken || D.yardsTaken) : D.yardsTaken}. Check injury news and current prices before using any of this. These are tracking picks, not betting advice.`;
  renderTabs(); renderGames(); renderPos(); renderSort();
  const { base, list } = filtered(); renderCats(base);
  document.getElementById('count').textContent = `${list.length} player${list.length === 1 ? '' : 's'}`;
  const board = document.getElementById('board'); board.replaceChildren();
  if (state.game !== 'all') {
    const g = games.find((x) => x.game === state.game);
    board.className = 'cols two';
    for (const t of [g.away, g.home]) board.append(column(t, impOf[t] != null ? `expected ${impOf[t]} pts` : '', list.filter((p) => p.team === t)));
  } else {
    board.className = 'cols';
    board.append(column(state.cat === 'all' ? 'All games' : state.cat, '', list));
  }
}
document.getElementById('q').addEventListener('input', (e) => { state.q = e.target.value; state.open = null; render(); });
document.getElementById('sort').addEventListener('change', (e) => { state.sort = e.target.value; render(); });
document.getElementById('small').addEventListener('change', (e) => { state.small = e.target.checked; render(); });
render();
// right after this browser's own Refresh odds: send the re-picked Parlays tab to the Worker for the record (Fanatics prices only,
// the book the board run logs; the Worker keeps it only if it really holds a fresh pull of the refreshed games)
(() => {
  let mine = null; try { mine = sessionStorage.getItem('nfl-live-sug'); sessionStorage.removeItem('nfl-live-sug'); } catch (e) {}
  const L = mine && BOOK === 'Fanatics' && window.GGLive && GGLive.saveSug ? liveSug() : null;
  if (L) GGLive.saveSug('nfl', { day: `${D.season}_wk${String(D.week).padStart(2, '0')}`, games: L.games.map((g) => (D.events || {})[g]).filter(Boolean), starts: D.starts, modes: L.sug });
})();
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => setTimeout(render, 0));   // nextpull.js and gamedrop.js mount on load: put tabs first, hide the games picker on Parlays
