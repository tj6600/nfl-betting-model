const D = JSON.parse(document.getElementById('multi-data').textContent);
// Multi-sport parlays (Thomas, 2026-11-24; multi.py builds the data): one parlay across NFL, NBA and NHL from each sport's own
// "Most likely to hit" legs. Pick all three sports or any two; every picked sport gets at least one leg, the rest are spread
// evenly and go to the likeliest legs left. One leg per game and per player in a slip; the suggestions never share a leg or a
// player. Legs from different games are close to independent, so a slip's chance is its legs' chances multiplied.
const GG = window.GGS || { unit: () => 10, book: () => 'Fanatics' };
const SPORTS = ['NFL', 'NBA', 'NHL'];
const COMBOS = [['NFL', 'NBA', 'NHL'], ['NFL', 'NBA'], ['NFL', 'NHL'], ['NBA', 'NHL']];
const BOOKS = ['Fanatics', 'DraftKings'];
const MAX_LEGS = 9, N_SUG = 6, EVEN = 2.0;
const el = (tag, cls, txt) => { const e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; };
const $ = (id) => document.getElementById(id);
const dec = (a) => (a > 0 ? 1 + a / 100 : 1 + 100 / -a);
const toAm = (d) => (d >= 2 ? Math.round((d - 1) * 100) : Math.round(-100 / (d - 1)));
const fmt = (o) => (o > 0 ? '+' : '') + o;
const pct = (p) => (p < 0.1 ? (p * 100).toFixed(1) : Math.round(p * 100)) + '%';
const when = (s) => new Date(s).toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' }).replace(':00', '');
const store = (k, v) => { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch (e) { return null; } return null; };
const S = { combo: 0, legs: 0, book: '', shuffle: 0 };
try { Object.assign(S, JSON.parse(store('multi-state') || '{}')); } catch (e) { /* storage unavailable */ }
if (!BOOKS.includes(S.book)) S.book = BOOKS.includes(GG.book && GG.book()) ? GG.book() : 'Fanatics';
S.shuffle = 0;
const save = () => store('multi-state', JSON.stringify({ combo: S.combo, legs: S.legs, book: S.book }));
const live = () => D.legs.filter((l) => l.start && Date.parse(l.start) > Date.now() && l.offers[S.book] != null);
const priced = (l) => Object.assign({}, l, { price: l.offers[S.book] });
// seeded shuffle: Shuffle reorders the legs a little (chance times a random 0.85-1.0) so the next set of slips is different
function rand(seed) { let s = seed * 9301 + 49297; return () => { s = (s * 9301 + 49297) % 233280; return s / 233280; }; }
function slips(sports, k, n) {
  const r = rand(S.shuffle + 1), pool = live().filter((l) => sports.includes(l.sport)).map(priced)
    .map((l) => ({ l, key: S.shuffle ? l.p * (0.85 + 0.15 * r()) : l.p })).sort((a, b) => b.key - a.key).map((x) => x.l);
  const cap = Math.ceil(k / sports.length), used = new Set(), out = [];
  for (let s = 0; s < n; s++) {
    const pick = [], games = new Set(), per = {};
    const fits = (l) => !used.has(l.id) && !(l.who && used.has(l.who)) && !games.has(l.game) && (per[l.sport] || 0) < cap && !(l.who && pick.some((x) => x.who === l.who));
    const take = (l) => { pick.push(l); games.add(l.game); per[l.sport] = (per[l.sport] || 0) + 1; };
    let ok = true;
    for (const sp of sports) { const l = pool.find((x) => x.sport === sp && fits(x)); if (!l) { ok = false; break; } take(l); }
    if (!ok) break;
    while (pick.length < k) { const l = pool.find(fits); if (!l) break; take(l); }
    if (pick.length < k) break;
    pick.forEach((l) => { used.add(l.id); if (l.who) used.add(l.who); });
    pick.sort((a, b) => SPORTS.indexOf(a.sport) - SPORTS.indexOf(b.sport) || Date.parse(a.start) - Date.parse(b.start));
    const d = pick.reduce((a, l) => a * dec(l.price), 1), p = pick.reduce((a, l) => a * l.p, 1);
    out.push({ legs: pick, d, p });
  }
  return out;
}
function best(sports) {   // fewest legs whose likeliest slip pays at least even money
  for (let k = sports.length; k <= MAX_LEGS; k++) { const s = slips(sports, k, 1)[0]; if (s && s.d >= EVEN) return k; }
  return sports.length;
}
function renderSlips() {
  const avail = {}; live().forEach((l) => { avail[l.sport] = (avail[l.sport] || 0) + 1; });
  const okCombo = (c) => c.every((s) => avail[s]);
  if (!okCombo(COMBOS[S.combo])) { const i = COMBOS.findIndex(okCombo); if (i >= 0) S.combo = i; }
  const sports = COMBOS[S.combo], star = best(sports);
  if (!S.legs || S.legs < sports.length) S.legs = star;
  $('lede').textContent = 'One parlay across NFL, NBA and NHL, built from each sport’s Most likely to hit legs. Pick all three sports or any two, and how many legs.';
  const B = $('board');
  // controls
  const bar = el('div', 'mx-bar');
  const r1 = el('div', 'mx-row');
  const sp = el('label', 'mx-sel'); sp.append(el('span', 'mx-lab', 'Sports'));
  const ss = el('select'); ss.setAttribute('aria-label', 'Sports');
  COMBOS.forEach((c, i) => {
    const miss = c.filter((s) => !avail[s]);
    const o = el('option', null, `${i === 0 ? 'All 3' : '2 of 3'}: ${c.join(' + ')}${miss.length ? ` (no ${miss.join('/')} legs yet)` : ''}`);
    o.value = i; o.disabled = !!miss.length; if (i === S.combo) o.selected = true; ss.append(o);
  });
  ss.onchange = () => { S.combo = +ss.value; S.legs = 0; S.shuffle = 0; save(); render(); };
  sp.append(ss); r1.append(sp); bar.append(r1);
  const r2 = el('div', 'mx-row');
  const lg = el('label', 'mx-sel'); lg.append(el('span', 'mx-lab', 'Legs'));
  const sel = el('select'); sel.setAttribute('aria-label', 'Number of legs');
  for (let k = sports.length; k <= MAX_LEGS; k++) { const o = el('option', null, `${k} legs${k === star ? ' ★' : ''}`); o.value = k; if (k === S.legs) o.selected = true; sel.append(o); }
  sel.onchange = () => { S.legs = +sel.value; S.shuffle = 0; save(); render(); };
  lg.append(sel); r2.append(lg);
  const bk = el('div', 'seg'); bk.setAttribute('role', 'group'); bk.setAttribute('aria-label', 'Book');
  BOOKS.forEach((b) => { const x = el('button', null, b); x.type = 'button'; x.setAttribute('aria-pressed', b === S.book); x.onclick = () => { if (S.book !== b) { S.book = b; S.shuffle = 0; save(); render(); } }; bk.append(x); });
  r2.append(bk);
  const sh = el('button', 'btn', '↻ Shuffle'); sh.type = 'button'; sh.onclick = () => { S.shuffle++; render(); };
  r2.append(sh); bar.append(r2);
  bar.append(el('p', 'mx-note', `★ = fewest legs that pay about even money or better. Legs available now: ${SPORTS.map((s) => `${s} ${avail[s] || 0}`).join(' · ')}.`));
  const none = SPORTS.filter((s) => !avail[s]);
  if (none.length) bar.append(el('p', 'mx-note', `${none.join(' and ')} ha${none.length > 1 ? 've' : 's'} no likely legs right now, so those choices are off until the board posts (NBA 2:47 PM, NHL 4:13 PM ET; NFL Monday and Saturday).`));
  B.append(bar);
  // suggestions
  const xs = slips(sports, S.legs, N_SUG);
  if (!xs.length) {
    const miss = sports.filter((s) => !avail[s]);
    B.append(el('div', 'bk-empty', miss.length ? `${miss.join(' and ')} ha${miss.length > 1 ? 've' : 's'} no likely legs right now. Each board posts its legs after its daily run (NBA 2:47 PM, NHL 4:13 PM ET; NFL Monday and Saturday).`
      : `Not enough different games and players for a ${S.legs}-leg slip with these sports. Try fewer legs.`));
    return;
  }
  if (S.shuffle && xs.length < N_SUG) B.append(el('p', 'mx-note', 'Shuffled: these are other likely legs, a little less likely than the first set.'));
  const cards = el('div', 'bk-cards'); B.append(cards);
  const unit = Number(GG.unit && GG.unit()) || 10;
  xs.forEach((s, i) => {
    const c = el('div', 'bk-card' + (i === 0 && !S.shuffle ? ' top' : ''));
    const h = el('div', 'bk-head'); h.append(el('span', 't', i === 0 && !S.shuffle ? 'Likeliest' : `Slip ${i + 1}`), el('span', 'mx-odds', `${fmt(toAm(s.d))} at ${S.book}`)); c.append(h);
    const pay = el('div', 'bk-pay');
    const kv = (k, v, cls) => { const d = el('div'); d.append(el('span', 'k', k), el('span', 'v' + (cls ? ' ' + cls : ''), v)); pay.append(d); };
    kv('Chance', pct(s.p)); kv(`$${unit} pays`, '$' + (unit * s.d).toFixed(2), 'win'); c.append(pay);
    for (const l of s.legs) {
      const r = el('div', 'bk-leg'), nm = el('span', 'nm');
      if (l.st && D.players[l.st.pk]) { const nb = el('button', 'namebtn', l.label); nb.type = 'button'; nb.title = 'See his games'; nb.onclick = () => showLog(l); nm.append(nb); }
      else nm.append(document.createTextNode(l.label));
      // team colors (Thomas, 2026-12-04; board/site/teams.js): the game's teams in their colors
      const sm = el('small'); sm.append(window.GGT ? GGT.pill(String(l.sport).toLowerCase(), l.game) : l.game, ` \u00b7 ${when(l.start)}`); nm.append(sm);
      const num = el('span', 'num'); num.append(document.createTextNode(fmt(l.price))); num.append(el('small', null, pct(l.p)));
      r.append(el('span', 'sp ' + l.sport, l.sport), nm, num); c.append(r);
    }
    const act = el('div', 'bk-actions'), b = el('button', 'btn', 'Share slip'); b.type = 'button';
    b.onclick = () => window.shareSlip && window.shareSlip({ title: `Multi-sport · ${s.legs.length}-leg parlay`,
      legs: s.legs.map((l) => ({ label: l.label, sub: `${l.game} · ${when(l.start)}`, odds: fmt(l.price), tag: l.sport })),
      odds: fmt(toAm(s.d)), chance: pct(s.p), pays: '$' + (unit * s.d).toFixed(2) });
    const lk = window.slipLink ? window.slipLink(S.book, s.legs.map((l) => ({ fx: (l.ids || {}).Fanatics, sid: (l.ids || {}).DraftKings }))) : { n: 0 };
    if (lk.url && lk.n === s.legs.length) { const a = el('a', 'btn dk', 'Open in ' + S.book); a.href = lk.url; a.target = '_blank'; a.rel = 'noopener'; act.append(a); }
    act.append(b); c.append(act);
    if (!(lk.url && lk.n === s.legs.length)) c.append(el('p', 'mx-note', lk.n ? `${S.book} link is missing for ${s.legs.length - lk.n} of these legs, so add the slip by hand.` : `No ${S.book} betslip link for these legs yet; add the slip by hand.`));
    cards.append(c);
  });
  $('foot').textContent = `Legs are each sport’s own Most likely to hit legs (NFL: the board’s chance; NBA: the book’s no-vig chance; NHL: the board’s chance), at ${S.book} prices, games not started yet. Chance = the legs’ chances multiplied (one leg per game, so they barely move together). Boards as of: ${SPORTS.filter((s) => D.taken[s]).map((s) => `${s} ${D.taken[s]}`).join(' · ')}. Built ${D.builtET}. Tracking picks, not betting advice.`;
}
// ---- Record (Thomas, 2026-11-25): every board run saves the first set of slips (before any Shuffle) for each sports
// choice, leg count and book; multi.py grades them with each sport's own results once the games finish.
function money(x) { return (x >= 0 ? '+$' : '-$') + Math.abs(x).toFixed(2); }
const EMPTY = { groups: [], by_sport: [], recent: [], open: 0 };
function recPeriod(bar) {
  const R = D.record || EMPTY;
  const bp = R.by_period || { menu: { day: [], week: [], month: [] }, reports: {} };
  const st = Object.assign({ kind: 'all', keys: {} }, recLoad('multi'));
  if (st.kind !== 'all' && !(bp.menu[st.kind] || []).length) st.kind = 'all';
  let key = null;
  if (st.kind !== 'all') { const l = bp.menu[st.kind]; let i = l.findIndex((x) => x.key === st.keys[st.kind]); if (i < 0) i = 0; key = l[i].key; st.keys[st.kind] = key; }
  recSave('multi', st);
  const redo = () => { recSave('multi', st); render(); };
  const seg = el('div', 'seg'); seg.setAttribute('role', 'group'); seg.setAttribute('aria-label', 'Time period');
  for (const [k, lab] of REC_KINDS) {
    const b = el('button', null, lab); b.type = 'button'; b.setAttribute('aria-pressed', st.kind === k);
    if (k !== 'all' && !(bp.menu[k] || []).length) { b.disabled = true; b.title = 'Nothing saved yet'; }
    b.onclick = () => { if (st.kind !== k) { st.kind = k; redo(); } }; seg.append(b);
  }
  const r1 = el('div', 'mx-row'); r1.append(seg); bar.append(r1);
  if (key) {
    const l = bp.menu[st.kind], i = l.findIndex((x) => x.key === key);
    const nav = el('div', 'recnav');
    const prev = el('button', 'arrow', '‹'); prev.type = 'button'; prev.setAttribute('aria-label', 'Earlier'); prev.disabled = i >= l.length - 1;
    const next = el('button', 'arrow', '›'); next.type = 'button'; next.setAttribute('aria-label', 'Later'); next.disabled = i <= 0;
    const sel = el('select'); sel.setAttribute('aria-label', 'Choose the ' + st.kind);
    l.forEach((x) => { const op = el('option', null, x.label); op.value = x.key; if (x.key === key) op.selected = true; sel.append(op); });
    sel.onchange = () => { st.keys[st.kind] = sel.value; redo(); };
    prev.onclick = () => { st.keys[st.kind] = l[i + 1].key; redo(); };
    next.onclick = () => { st.keys[st.kind] = l[i - 1].key; redo(); };
    nav.append(prev, sel, next); const r2 = el('div', 'mx-row'); r2.append(nav); bar.append(r2);
    bar.append(el('p', 'mx-note', (st.kind === 'week' ? 'Weeks run Monday to Sunday. ' : '') + 'A slip counts on the day of its last game.'));
  }
  return { key, R: key ? (bp.reports[key] || EMPTY) : R, label: key ? bp.menu[st.kind].find((x) => x.key === key).label : '' };
}
// the setting you pick (Thomas, 2026-11-25): the record leads with the slips for one Sports / Legs / Book choice, the same
// slips the Slips tab showed for it; the all-settings tables follow
function renderMine(B, R, stake, label) {
  const box = el('div', 'mx-bar'); B.append(box);
  box.append(el('h2', 'colhead', 'Your setting'));
  const r1 = el('div', 'mx-row');
  const sp = el('label', 'mx-sel'); sp.append(el('span', 'mx-lab', 'Sports'));
  const ss = el('select'); ss.setAttribute('aria-label', 'Sports');
  COMBOS.forEach((c, i) => { const o = el('option', null, `${i === 0 ? 'All 3' : '2 of 3'}: ${c.join(' + ')}`); o.value = i; if (i === S.combo) o.selected = true; ss.append(o); });
  ss.onchange = () => { S.combo = +ss.value; if (S.legs < COMBOS[S.combo].length) S.legs = COMBOS[S.combo].length; save(); render(); };
  sp.append(ss); r1.append(sp); box.append(r1);
  const sports = COMBOS[S.combo];
  if (!S.legs || S.legs < sports.length) S.legs = best(sports);
  const r2 = el('div', 'mx-row');
  const lg = el('label', 'mx-sel'); lg.append(el('span', 'mx-lab', 'Legs'));
  const sel = el('select'); sel.setAttribute('aria-label', 'Number of legs');
  for (let k = sports.length; k <= MAX_LEGS; k++) { const o = el('option', null, `${k} legs`); o.value = k; if (k === S.legs) o.selected = true; sel.append(o); }
  sel.onchange = () => { S.legs = +sel.value; save(); render(); };
  lg.append(sel); r2.append(lg);
  const bk = el('div', 'seg'); bk.setAttribute('role', 'group'); bk.setAttribute('aria-label', 'Book');
  BOOKS.forEach((b) => { const x = el('button', null, b); x.type = 'button'; x.setAttribute('aria-pressed', b === S.book); x.onclick = () => { if (S.book !== b) { S.book = b; save(); render(); } }; bk.append(x); });
  r2.append(bk); box.append(r2);
  const x = (R.sets || {})[`${sports.join('+')}|${S.legs}|${S.book}`];
  const n = x ? x.won + x.lost : 0;
  if (!x || !(n + x.push)) {
    box.append(el('p', 'mx-note', `No graded ${sports.join(' + ')} ${S.legs}-leg slips at ${S.book}${label ? ' for ' + label : ''} yet${x && x.open ? ` (${x.open} waiting on their games)` : ''}.`));
    return;
  }
  const t = el('div', 'tiles');
  for (const [k, v, s] of [['Slips', `${x.won}-${x.lost}${x.push ? '-' + x.push : ''}`, n ? `${pct(x.won / n)} hit · expected ${pct(x.exp / n)}` : ''],
    [`Profit on $${stake} each`, money(x.units * stake), x.open ? `${x.open} still waiting` : '']]) {
    const d = el('div', 'tile'); d.append(el('span', 'k', k), el('span', 'big', v), el('span', 's', s)); t.append(d);
  }
  box.append(t);
  const l = el('div', 'bk-list');
  for (const s of x.slips) {
    const r = el('div', 'bk-row'); r.style.cursor = 'default'; r.style.gridTemplateColumns = 'auto minmax(0, 1fr) auto';
    r.append(el('span', s.result === 'won' ? 'res-w' : s.result === 'lost' ? 'res-l' : 'count', s.result === 'won' ? 'W' : s.result === 'lost' ? 'L' : 'P'));
    const nm = el('div'); nm.append(el('b', null, s.legs.map((y) => y.label + (y.result === 'win' ? ' ✓' : y.result === 'loss' ? ' ✗' : '')).join(' + ')));
    nm.append(el('small', null, `${s.gday} · ${s.top ? 'Likeliest · ' : ''}${fmt(toAm(s.ret))} · said ${pct(s.p)}`)); r.append(nm);
    r.append(el('span', 'num', s.units == null ? '' : money(s.units * stake))); l.append(r);
  }
  box.append(l);
}
function renderRecord() {
  const B = $('board'), stake = D.stake || 10;
  const bar = el('div', 'mx-bar'); B.append(bar);
  const { R, label, key } = recPeriod(bar);   // the day/week/month picker now sits on top and filters the Parlays tab slips too (Thomas, 2026-12-27)
  if (D.winrec && window.GGW) { B.append(GGW.record(D.winrec, key, label)); B.append(el('h2', 'colhead', 'Build your own: saved slips')); }
  B.append(el('p', 'mx-note', `Every board run saves the slips this page shows first (before Shuffle) for each sports choice, leg count and book, and grades them at the saved price once the games finish. A slip shown again by a later run counts once. Profit is $${stake} a slip.`));
  if (!R.groups.length) {
    B.append(el('div', 'bk-empty', (label ? `No graded slips for ${label}` : 'No graded slips yet') + (R.open ? `: ${R.open} saved slips are waiting on their games.` : '.')
      + ' Results post after each sport’s grading run (overnight, and after Sunday’s NFL games).'));
    return;
  }
  renderMine(B, R, stake, label);
  B.append(el('h2', 'colhead', 'Every saved slip, all settings'));
  B.append(el('p', 'mx-note', 'All sports choices, leg counts 2 to 9, both books, and Slip 2 to Slip 6 of each set, so most of these are long shots. A slip with an NFL leg counts as lost as soon as one of its other legs loses.'));
  const a = R.groups[0], t = el('div', 'tiles');
  const nl = R.by_sport.reduce((x, s) => x + s.n, 0), wl = R.by_sport.reduce((x, s) => x + s.won, 0);
  for (const [k, v, s] of [['Slips', `${a.won}-${a.lost}`, `${pct(a.hit)} hit · expected ${pct(a.exp_hit)}`], [`Profit on $${stake} each`, money(a.dollars), `${a.roi >= 0 ? '+' : ''}${(a.roi * 100).toFixed(1)}% per slip`],
    ['Legs', `${wl}-${nl - wl}`, nl ? `${pct(wl / nl)} of legs hit` : '']]) {
    const d = el('div', 'tile'); d.append(el('span', 'k', k), el('span', 'big', v), el('span', 's', s)); t.append(d);
  }
  B.append(t);
  const table = (heads, rows) => { const w = el('div', 'tablewrap'), tb = el('table', 'res'), hr = el('tr'); heads.forEach((h, i) => hr.append(el('th', i ? 'num' : null, h))); tb.append(hr); rows.forEach((r) => tb.append(r)); w.append(tb); return w; };
  const row = (cells, cls) => { const r = el('tr', cls); cells.forEach((c, i) => r.append(el('td', i ? 'num' : null, c))); return r; };
  B.append(table(['Group', 'W-L', 'Hit', 'Expected', `Profit ($${stake})`], R.groups.map((g) => row([g.group, `${g.won}-${g.lost}`, pct(g.hit), pct(g.exp_hit), money(g.dollars)], g.sub ? 'mx-sub' : null))));
  if (R.by_sport.length) {
    B.append(el('h2', 'colhead', 'Legs by sport'));
    B.append(el('p', 'mx-note', 'Each different leg that went into a saved slip, as a straight bet. A sport well under its expected hit rate is the one sinking slips.'));
    B.append(table(['Sport', 'W-L', 'Hit', 'Expected'], R.by_sport.map((s) => row([s.sport, `${s.won}-${s.n - s.won}`, pct(s.won / s.n), pct(s.exp)]))));
  }
  if (R.open) B.append(el('p', 'note', `${R.open} saved slips are still waiting on results.`));
  if (R.recent.length) {
    B.append(el('h2', 'colhead', 'Latest graded likeliest slips'));
    const l = el('div', 'bk-list');
    for (const s of R.recent) {
      const r = el('div', 'bk-row'); r.style.cursor = 'default'; r.style.gridTemplateColumns = 'auto minmax(0, 1fr) auto';
      r.append(el('span', s.result === 'won' ? 'res-w' : s.result === 'lost' ? 'res-l' : 'count', s.result === 'won' ? 'W' : s.result === 'lost' ? 'L' : 'P'));
      const n = el('div'); n.append(el('b', null, s.legs.map((x) => x.label + (x.result === 'win' ? ' ✓' : x.result === 'loss' ? ' ✗' : '')).join(' + ')));
      n.append(el('small', null, `${s.gday} · ${s.combo.replace(/\+/g, ' + ')} · ${s.size} legs${s.star ? ' ★' : ''} · ${fmt(toAm(s.ret))} at ${s.book} · said ${pct(s.p)}`)); r.append(n);
      r.append(el('span', 'num', s.units == null ? '' : money(s.units * stake))); l.append(r);
    }
    B.append(l);
  }
}
// Parlays tab (Thomas, 2026-12-22, as the NFL/NBA/NHL pages): multi.py tab() builds one card per sports choice plus the best
// cross-sport combo, drawn by board/site/sugwin.js; the old builder stays as "Build your own"
const HAS_TAB = !!(D.sug && D.sug.cards && window.GGW);
const TABS = (HAS_TAB ? [['parlays', 'Parlays']] : []).concat([['slips', HAS_TAB ? 'Build your own' : 'Slips'], ['record', 'Record']]);
let tab = store('multi-tab');
if (!TABS.some(([k]) => k === tab)) tab = TABS[0][0];
function renderParlays() {
  $('lede').textContent = 'Suggested parlays across NFL, NBA and NHL, built from each sport’s likeliest bets at Fanatics. Every card mixes the sports it names; the options never share a leg or a player.';
  const page = (L) => D.legs.find((x) => x.sport === L.sport && x.id === L.pg) || null;
  GGW.parlays($('board'), { sport: 'multi', sug: D.sug, book: 'Fanatics', rerender: render,
    leg: page,
    label: (l) => { if (l.st && D.players[l.st.pk]) { const nb = el('button', 'namebtn', l.label); nb.type = 'button'; nb.title = 'See his games'; nb.onclick = () => showLog(l); return nb; } return el('b', null, l.label); },
    sub: (L) => { const sm = el('small'); sm.append(el('span', 'sp ' + L.sport, L.sport), ' ', window.GGT ? GGT.pill(String(L.sport).toLowerCase(), L.game) : L.game, ` \u00b7 ${when(L.start)}`); return sm; },
    link: (ls) => (window.slipLink ? window.slipLink('Fanatics', ls.map((l) => ({ fx: (l.ids || {}).Fanatics, sid: (l.ids || {}).DraftKings }))) : null),
    note: 'Legs are each sport’s own Most likely to hit legs at Fanatics, games not started yet; legs from different games are close to independent, so a slip’s chance is its legs’ chances multiplied. Every option is logged and graded in the Record tab.' });
  $('foot').textContent = `Boards as of: ${SPORTS.filter((s) => D.taken[s]).map((s) => `${s} ${D.taken[s]}`).join(' · ')}. Built ${D.builtET}. Tracking picks, not betting advice.`;
}
function render() {
  const tabs = $('tabs'); tabs.replaceChildren();
  for (const [k, t] of TABS) {
    const b = el('button', 'tab', t); b.type = 'button'; b.setAttribute('role', 'tab'); b.setAttribute('aria-selected', k === tab);
    b.onclick = () => { tab = k; store('multi-tab', k); render(); window.scrollTo(0, 0); }; tabs.append(b);
  }
  $('board').replaceChildren(); $('foot').textContent = '';
  (tab === 'record' ? renderRecord : tab === 'parlays' ? renderParlays : renderSlips)();
}
render();
// a player's games (Thomas, 2026-11-24): tap the player in a slip; the leg's stat column is marked green when the game clears
// the leg's line (red when it doesn't), with a hit count on top
function showLog(l) {
  const P = D.players[l.st.pk], st = l.st, prev = document.activeElement;
  const ov = el('div', 'overlay'), pn = el('div', 'logpanel'); pn.setAttribute('role', 'dialog'); pn.setAttribute('aria-modal', 'true'); pn.setAttribute('aria-label', `${P.name} games`);
  const close = () => { ov.remove(); document.removeEventListener('keydown', esc); if (prev) prev.focus(); };
  const esc = (e) => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', esc); ov.onclick = (e) => { if (e.target === ov) close(); };
  const hd = el('div', 'loghead'), t = el('div'); t.append(el('h2', null, P.name), el('span', 'dim', `${l.sport} \u00b7 ${P.sub}`));
  const x = el('button', 'x', '\u00d7'); x.type = 'button'; x.setAttribute('aria-label', 'Close'); x.onclick = close; hd.append(t, x); pn.append(hd);
  const has = st.col != null, played = P.rows.filter((r) => r[2] != null);
  const ok = (r) => (st.side === 'Under' ? r[st.col] < st.line : r[st.col] > st.line);
  if (has && played.length) { const h = played.filter(ok).length; pn.append(el('p', 'loghit', `${l.label}: cleared in ${h} of his last ${played.length} games (${Math.round(100 * h / played.length)}%).`)); }
  const wrap = el('div', 'tablewrap'), tb = el('table', 'res'), hr = el('tr');
  P.cols.forEach((c, i) => hr.append(el('th', i > 1 ? 'num' : null, c))); tb.append(hr);
  for (const r of P.rows) {
    const tr = el('tr');
    if (r[2] == null) { tr.append(el('td', null, String(r[0])), el('td', null, r[1])); const td = el('td', 'dim', 'Did not play'); td.colSpan = P.cols.length - 2; tr.append(td); }
    else r.forEach((v, i) => tr.append(el('td', (i > 1 ? 'num' : '') + (has && i === st.col ? (ok(r) ? ' pos' : ' neg') : ''), v == null ? '\u2014' : String(v))));
    tb.append(tr);
  }
  wrap.append(tb); pn.append(wrap);
  pn.append(el('p', 'note logfoot', `${l.sport === 'NFL' ? 'This season, by week.' : 'His most recent games, newest first.'} Past games show his range, not a forecast: role, injuries and the opponent matter. The chance on the slip is ${l.sport === 'NBA' ? 'the book\u2019s own' : 'the board\u2019s'}.`));
  ov.append(pn); document.body.append(ov); x.focus();
}
