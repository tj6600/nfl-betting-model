const D = JSON.parse(document.getElementById('nba-data').textContent);
// the board's book (scripts/nba_board.py): Fanatics when it prices the slate, else DraftKings (Thomas, 2026-11-23)
// your favorite book (My settings) where it has the bet; else the board's book (board/site/settings.js rebook)
const BK = (window.GGS && GGS.rebook ? GGS.rebook(D.legs, [D.players, D.games]) : null) || D.book || 'DraftKings';
// games that have started: the books pull pregame lines at the start, so their legs leave suggestions and the betslip link
const STARTS = {}; (D.games || []).forEach((g) => { if (g.start) STARTS[g.game] = g.start; });
const started = (game) => !!STARTS[game] && Date.parse(STARTS[game]) <= Date.now();
const LEG = Object.fromEntries(D.legs.map((l) => [l.id, l]));
const P_BY = Object.fromEntries(D.players.map((p) => [p.id, p]));
// "Line changed?" (board/site/lines.js): the user enters the book's new price; chances are the book's own (no model), so the
// leg is re-priced from the new price alone
function patchNba() {
  for (const p of D.players) for (const k in p.props) {
    const pr = p.props[k]; p.edited = false;
    for (const sd of ['over', 'under']) { const x = pr[sd], L = x && LEG[x.id]; if (!L) continue; Object.assign(x, { price: L.price, p: L.p, edge: L.edge, ev: L.ev }); pr.line = L.line; if (L.edited) p.edited = true; }
  }
}
LineEdit.setup({ sport: 'nba', stamp: [D.day, D.altTaken, D.propsTaken].join('|'), legs: D.legs, model: () => null, name: (L) => L.label,
  bar: (r) => r.p >= 0.55 && r.price >= -400, barText: '55%+ to hit, -400 or longer',
  inSlip: (L) => slip.includes(L.id), swap: (a, b) => { slip = slip.map((i) => (i === a ? b : i)); sugIdx = -1; saveSlip(); render(); },
  weight: () => 0,
  sibling: (L) => D.legs.find((x) => x.id !== L.id && !x.alt && x.gid === L.gid && x.market === L.market && x.pid === L.pid) || null,
  onChange: () => { patchNba(); render(); } });
patchNba();
const STATS = [['pts', 'Points'], ['reb', 'Rebounds'], ['ast', 'Assists'], ['fg3m', 'Threes'], ['pra', 'Pts+Reb+Ast']];
const SL = Object.fromEntries(STATS);
const TABS = [['games', 'Games']].concat(STATS).concat([['parlay', 'Parlay builder'], ['sim', 'Simulation'], ['record', 'Model record']]);
const state = { tab: 'games', game: 'all', pos: 'all', q: '', sort: 'edge', pmin: 0.25, pq: '' };
const el = (tag, cls, txt) => { const e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; };
// team colors (Thomas, 2026-12-04; board/site/teams.js): a game's teams shown in their colors; plain text if teams.js didn't load
const tg = (g) => (window.GGT ? GGT.pill('nba', g) : document.createTextNode(g));
const tx = (tag, cls, pre, g, post) => { const e = el(tag, cls); e.append(pre || '', tg(g), post || ''); return e; };
const fmt = (o) => o == null ? '—' : (o > 0 ? '+' : '') + o;
const pct = (p) => p == null ? '—' : p < 0.01 ? (p * 100).toFixed(2) + '%' : Math.round(p * 100) + '%';
const sgn = (x) => (x > 0 ? '+' : '') + x;
const dec = (a) => a > 0 ? 1 + a / 100 : 1 + 100 / -a;
// price check (Thomas, 2026-12-03; books.better): another book paying 1+ pt more at the same number (BetMGM, Caesars, BetRivers or a My settings book)
const shopTxt = (L) => (L.shop && L.shop[0] !== L.book && 1 / dec(L.price) - 1 / dec(L.shop[1]) >= 0.01 ? ` · ${L.shop[0]} ${fmt(L.shop[1])} pays more` : '');
const toAm = (d) => d >= 2 ? Math.round((d - 1) * 100) : Math.round(-100 / (d - 1));
const $ = (id) => document.getElementById(id);
let slip = [];
try { slip = JSON.parse(localStorage.getItem('nba-slip-' + D.day) || '[]').filter((id) => LEG[id]); } catch (e) { slip = []; }
const saveSlip = () => { try { localStorage.setItem('nba-slip-' + D.day, JSON.stringify(slip)); } catch (e) {} };
// suggested parlays are built here so the leg count can be chosen: best remaining legs, 1 per game and 1 per player,
// no leg reused across suggestions (same rule as scripts/nhl_board.py)
// two ways to build: 'value' = biggest edge first (scripts/nhl_board.py pool); 'likely' = most likely to hit first,
// among legs that still pay more than they risk on average (edge 1+ pt) and carry no flags
// alternate lines (alt: true, Over only, e.g. "25+ points") as in the NFL builder: a shaky Over main line (under 60%) gives way to
// the same player's likeliest fairly priced alt line at 60%+, and Most likely to hit slips of 3+ legs lead with alt lines
// that are 70%+, cost at most 3 pts of juice and are priced -500 or longer, likeliest first (parlays.py uses the same rules)
// Thomas, 2026-11-16: no leg heavier than -200 and at most 3 legs (live grading: 3+ leg parlays 0 for ~200 on NBA), 'likely' legs judged on
// their chance at no worse than DraftKings' usual juice (edge -3+) instead of a model edge (parlays.py likely(), MAX_JUICE, SHORT_SIZES)
const SECURE = 0.6, ALT_FIRST_P = 0.7, ALT_FIRST_SIZE = 3, ALT_JUICE = 3, ALT_MIN_PRICE = -200, MAX_LEGS = 3;
const ALT_BY = {};
for (const l of D.legs) if (l.alt && !l.flags.length && l.p >= SECURE && l.edge >= -3 && l.price >= ALT_MIN_PRICE) (ALT_BY[l.pid + '|' + l.market] = ALT_BY[l.pid + '|' + l.market] || []).push(l);
Object.values(ALT_BY).forEach((xs) => xs.sort((a, b) => b.p - a.p));
// My settings (board/site/settings.js, Thomas 2026-11-23): the user's max juice, minimum chance, hidden markets/teams/players
// and pinned favorites shape the suggestions here; with no settings every leg passes, as before
const GG = window.GGS || { ok: () => true, shown: () => true, pin: (x) => x, unit: () => 10, track: () => null, noteEl: () => null, x: {} };
const safer = (l) => (l.alt || l.side !== 'Over' || l.p >= SECURE) ? l : ((ALT_BY[l.pid + '|' + l.market] || []).find((a) => a.p > l.p && GG.ok(a)) || l);
const dedupe = (xs) => { const s = new Set(); return xs.filter((l) => !s.has(l.id) && s.add(l.id)); };
const ALT_FIRST = D.legs.filter((l) => l.alt && !l.flags.length && l.p >= ALT_FIRST_P && l.edge >= -ALT_JUICE && l.price >= ALT_MIN_PRICE).sort((a, b) => b.p - a.p || b.edge - a.edge);
const capped = (xs) => xs.filter((l) => l.price >= ALT_MIN_PRICE);
// Most likely to hit (Thomas, 2026-11-24): chances are the book's own, so ranking by chance is honest. The Nov 11-17 likely
// legs said 60% and hit 45% because the old rule only let in main lines where the model argued with DraftKings, and the model's
// strong opinions were backwards. Now: alt rungs 60%+ priced -400 or longer, moneylines and main-line Overs 55%+ at -200 or
// longer, no threes Overs and no main-line Unders, nothing flagged (injury report, returning, a teammate ruled out after the odds
// pull). Same rule as parlays.py nba_likely(). With no model edge nothing is Best value, so the builder only builds for chance.
const NBA_ALT_MIN = -400;
const nbaLikely = (l) => !l.flags.length && (l.alt ? l.p >= 0.6 && l.price >= NBA_ALT_MIN
  : l.market === 'moneyline' ? l.p >= 0.55 && l.price >= ALT_MIN_PRICE
  : !!l.pid && l.side === 'Over' && l.market !== 'fg3m' && l.p >= 0.55 && l.price >= ALT_MIN_PRICE);
const VALUE_POOL = [];
const LIKELY_POOL = D.legs.filter(nbaLikely).sort((a, b) => b.p - a.p || b.edge - a.edge);
let mode = 'likely';
let POOL = LIKELY_POOL;
// market filter: pick any mix of markets (e.g. Points + Assists); none picked = every market. Suggestions follow it.
let KINDS = new Set();
const OPEN = new Set(), GLIM = {};
try { KINDS = new Set(JSON.parse(localStorage.getItem('nba-kinds') || '[]')); } catch (e) {}
const kindOk = (L) => !KINDS.size || KINDS.has(L.kind);
const MKTS = [...new Set(D.legs.map((L) => L.kind))];
// markets DraftKings won't take in a same-game parlay: such a leg can't share its game with any other leg
const NO_SGP = new Set();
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
const WIN_MKT = new Set(['moneyline', 'spread', 'puckline']);
const ties = (L) => [L.id, 'k:' + sideKey(L), ...(L.pid ? ['p:' + L.pid] : []), ...(WIN_MKT.has(L.market) && (!L.pid || L.kind === 'Winner') ? ['w:' + L.game] : [])];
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
// one market of one game (of one player for props): a slip never holds two of them, e.g. both teams to win
const sideKey = (L) => `${L.game}|${L.market}|${L.pid && L.kind !== 'Winner' ? L.pid : ''}`;
// the usual pool for a slip of this size (relax 0 in buildSlips)
const usualPool = (size) => POOL.filter((L) => kindOk(L) && !started(L.game) && GG.ok(L));
// next-best legs (Thomas, 2026-11-19): every other leg not yet started, ranked like the mode (chance for Most likely to hit, edge for
// Best value), with legs that carry no flags, are priced no shorter than ALT_MIN_PRICE and are 40%+ to hit ahead of the rest
// fill order (Thomas, 2026-11-19): alt-line rungs that are 60%+ to hit and priced -500 or longer go first (likeliest first, since
// they hit more often than next-best main lines), then the next-best legs. Boards with no alt lines saved go straight to next-best.
const FILL_ALT_P = 0.6, FILL_ALT_MIN = -500;
const fillTag = (L) => (L.alt ? 'alt line' : 'next-best');
const HAS_ALT = D.legs.some((L) => L.alt);
// "2 alt lines and 1 next-best leg" for the warnings and the share card
function fillWords(ls) {
  const a = ls.filter((l) => l.alt).length, b = ls.length - a, w = [];
  if (a) w.push(`${a} alt line${a === 1 ? '' : 's'}`); if (b) w.push(`${b} next-best leg${b === 1 ? '' : 's'}`);
  return w.join(' and ');
}
const fillHow = () => (HAS_ALT ? 'likely alt lines first (60%+ to hit), then next-best legs' : 'the next-best legs');
function fillPool() {
  const by = mode === 'likely' ? (a, b) => b.p - a.p || b.edge - a.edge : (a, b) => b.edge - a.edge || b.p - a.p;
  const ls = D.legs.filter((L) => kindOk(L) && !started(L.game) && GG.ok(L));
  const ok = (L) => !L.flags.length && L.price >= ALT_MIN_PRICE && L.p >= 0.4;
  const alt = ls.filter((L) => L.alt && !L.flags.length && L.p >= FILL_ALT_P && L.price >= FILL_ALT_MIN).sort((a, b) => b.p - a.p || b.edge - a.edge);
  const rest = ls.filter((L) => !alt.includes(L));
  // Most likely to hit never fills with longshots (under 40% to hit, e.g. a +360 anytime TD): a shorter slip beats a junk leg (Thomas, 2026-11-24)
  const junk = (x) => mode === 'likely' && x.p < 0.4;
  return alt.concat(rest.filter(ok).sort(by), rest.filter((L) => !ok(L) && !junk(L)).sort(by));
}
// relax: 0 = usual rules; 1 = next-best legs fill in after the usual ones; 2 = also any number of legs per game and market;
// 3 = also more than one leg per player; 4 = as many legs as the slate has (a shorter slip than asked when it runs out)
function buildSlips(size, n = 6, relax = 0, used = new Set()) {
  let pool = usualPool(size);
  if (relax) pool = dedupe(pool.concat(fillPool()));
  pool = GG.pin(pool);   // pinned teams and players first (My settings)
  const nG = new Set(pool.map((L) => L.game)).size;
  const perGame = relax >= 2 ? size : Math.min(3, Math.max(size > 6 ? 3 : 1, Math.ceil(size / Math.max(1, nG))));   // more per game only when the slate is too small
  const metric = mode === 'likely' ? (L) => L.p : (L) => L.edge / 100;
  return many(pool, size, n, (pool, size, allowed, cap) => {
    if (relax >= 2) cap = size;
    const slip = [], g = {}, pl = new Set(), fm = {}, sk = new Set();
    const fits = (L) => {
      if (sk.has(sideKey(L))) return false;   // never both sides (or two lines) of one market
      if (!allowed(L) || (g[L.game] || 0) >= perGame || (relax < 3 && L.pid && pl.has(L.pid)) || (fm[fam(L)] || 0) >= cap) return false;
      return !((g[L.game] || 0) && (NO_SGP.has(L.kind) || slip.some((x) => x.game === L.game && NO_SGP.has(x.kind))));
    };
    while (slip.length < size) {
      const c = []; for (const L of pool) if (fits(L) && c.push(L) >= LINK_W) break;
      if (!c.length) break;
      const L = linkedPick(c, slip, metric, simLink);
      slip.push(L); sk.add(sideKey(L)); g[L.game] = (g[L.game] || 0) + 1; fm[fam(L)] = (fm[fam(L)] || 0) + 1; if (L.pid) pl.add(L.pid);
    }
    return slip.length >= size || (relax >= 4 && slip.length) ? slip : null;
  }, used);
}
// Game simulation (board/site/sim.js, Thomas 2026-11-24; correlations from scripts/nba_sim_fit.py on 2,889 games): a player's
// points, rebounds, assists and threes rise and fall together, a team winning big goes with its players' stats, high totals lift
// everyone's scoring. Each next leg is chosen from the next few that fit (LINK_W) by its chance given the slip's other legs from
// its game; the mode's own leg stays first unless another is half a point better after the links (parlays.py linked_pick()).
const LINK_W = 6, LINK_EPS = 0.005;
const SIM_POS = Object.fromEntries((D.players || []).map((x) => [String(x.id), x.pos]));
const simReady = () => !!(window.GameSim && GameSim.ready('nba') && GameSim.nba);
const simLink = (a, b) => (simReady() ? GameSim.nba.link(a, b, D.legs || [], (l) => SIM_POS[String(l.pid)]) : 1);
function linkedPick(c, slip, metric, link) {
  if (!slip.length || c.length < 2) return c[0];
  const gain = (L) => { let r = 1; for (const x of slip) if (x.game === L.game) r *= link(L, x); return Math.min(1, L.p * r) - L.p; };
  let best = c[0], bg = gain(best);
  for (const L of c.slice(1)) { const g = gain(L); if (g > bg + LINK_EPS && metric(L) + g > metric(best) + bg + LINK_EPS) { best = L; bg = g; } }
  return best;
}
// growth score: Kelly bankroll growth of the slip, with each leg's chance cut 2 points for model error
const simOf = (ls, shade = 0) => (simReady() ? GameSim.nba.parlay(ls, D.legs || [], (l) => SIM_POS[String(l.pid)], shade) : null);
function growth(ids) {
  const sm = simOf(ids.map((id) => LEG[id]), 0.02);
  const p = sm ? sm.p : ids.reduce((a, id) => a * Math.max(0.01, LEG[id].p - 0.02), 1), b = ids.reduce((a, id) => a * dec(LEG[id].price), 1) - 1;
  const f = (b * p - (1 - p)) / b; if (f <= 0) return 0;
  return p * Math.log(1 + f * b) + (1 - p) * Math.log(1 - f);
}
// Legs picker (Thomas, 2026-11-19): any size from 1 to 12 from a menu. A size the usual rules can't fill is still built, with the
// next-best legs (relax levels in buildSlips); those legs are marked and warned about. ★ marks the best size among the usual ones.
const MAX_PICK = 12, EVEN = 1.909;
let SIZES = [], BEST = null, OK_SIZES = new Set(), FILL = 0, FILLS = [];
const curFill = () => FILLS[Math.max(0, sugIdx)] || 0;   // the shown suggestion's relax level
// best parlay size by growth; when no parlay has positive growth (or none can be built), suggest a straight bet
function sizesFor() {
  OK_SIZES = new Set(Array.from({ length: MAX_PICK }, (_, i) => i + 1).filter((k) => buildSlips(k, 1).length));
  SIZES = [...OK_SIZES].filter((k) => k <= MAX_LEGS);
  // ★ (NBA, Thomas 2026-11-24: likely legs that still pay about what they risk): with no model edge every size loses the book's cut,
  // so the star marks the fewest legs whose top slip pays about even money (-110 or longer), else the most legs the cap allows
  const pays = (k) => buildSlips(k, 1)[0].reduce((a, id) => a * dec(LEG[id].price), 1);
  BEST = SIZES.find((k) => pays(k) >= EVEN) || (SIZES.length ? SIZES[SIZES.length - 1] : null);
}
sizesFor();
const sizeName = (k) => (k === 1 ? 'Straight' : String(k));
let legCount = null;
try { legCount = +localStorage.getItem('nba-legs') || null; } catch (e) {}
if (!(legCount >= 1 && legCount <= MAX_PICK)) legCount = BEST || 1;
let SLIPS = [];
const setMode = (m) => {
  mode = 'likely'; POOL = LIKELY_POOL;
  sizesFor(); if (!legCount) legCount = BEST || 1;
};
const setSize = (k) => { legCount = k; try { localStorage.setItem('nba-legs', k); } catch (e) {} SLIPS = !k ? [] : slipsFor(k); };
// the first relax level that builds at least one slip of k legs (FILL says which); the saved suggestions as a last resort
function slipsFor(k) {
  for (let r = 0; r <= 4; r++) {
    const used = new Set(), s = buildSlips(k, 6, r, used); if (!s.length) continue;
    FILL = r; FILLS = s.map(() => r);
    // suggestions share no legs (many()): when the usual legs run out before 6 slips, more come from the next-best legs (marked ⚠)
    if (r === 0 && s.length < 6) { const more = buildSlips(k, 6 - s.length, 1, used); s.push(...more); more.forEach(() => FILLS.push(1)); }
    return s;
  }
  FILL = 0; FILLS = []; return D.slips || [];
}
const sizeOpt = (k) => (k === 1 ? '1 · straight bet' : `${k} legs`) + (k === BEST ? ' ★' : '') + (OK_SIZES.has(k) ? '' : ' ⚠');
setSize(legCount);
let sugIdx = -1;   // which suggestion is loaded (-1 = own slip)
let saved = [];
try { saved = JSON.parse(localStorage.getItem('nba-saved-' + D.day) || '[]').map((s) => ({ ...s, legs: s.legs.filter((id) => LEG[id]) })).filter((s) => s.legs.length); } catch (e) { saved = []; }
const saveSaved = () => { try { localStorage.setItem('nba-saved-' + D.day, JSON.stringify(saved)); } catch (e) {} };
const loadSug = (i) => { sugIdx = (i + SLIPS.length) % SLIPS.length; slip = SLIPS[sugIdx].slice(); saveSlip(); render(); };
const hasProps = D.players.some((p) => Object.values(p.props).some((x) => x.line != null));
if (!hasProps) state.sort = 'chance';
// a player's likeliest alt rung for one stat that the board would use (props tabs when no main lines were pulled)
const ALT_OF = {};
for (const l of D.legs) if (l.alt && nbaLikely(l)) { const k = l.pid + '|' + l.market; if (!ALT_OF[k] || l.line > ALT_OF[k].line) ALT_OF[k] = l; }

const nLegs = (k) => `${k} leg${k === 1 ? '' : 's'}`;
// warning under the Legs menu when the chosen size needs next-best legs or goes past the usual cap
function fillWarn() {
  const t = [];
  const got = SLIPS.length ? SLIPS[0].length : 0;
  if (curFill() >= 4) t.push(`Only ${got} leg${got === 1 ? '' : 's'} can go in one slip on this slate, so this parlay has ${got}, not ${nLegs(legCount)}.`);
  else if (curFill()) t.push(`Not enough legs meet the usual bar for ${nLegs(legCount)}, so this parlay is filled with ${fillHow()} (marked ⚠ below)${HAS_ALT ? '' : '. No alt lines are on this board yet'}${curFill() >= 2 ? ', with more legs from the same game, market or player than usual' : ''}. Expect a lower hit chance and value.`);
  if (legCount > MAX_LEGS) t.push(`${nLegs(legCount)} is past the usual ${MAX_LEGS}-leg cap: every extra leg multiplies the chance of a miss.`);
  if (!t.length) return null;
  const ul = el('ul', 'warns'); ul.style.paddingTop = '8px'; ul.style.paddingBottom = '0'; t.forEach((x) => ul.append(el('li', 'warn', '⚠ ' + x))); return ul;
}
// legs of a loaded suggestion that came from the next-best fill, not the usual pool
const fillers = (legs) => { if (sugIdx < 0 || !curFill()) return new Set(); const u = new Set(usualPool(legCount).map((L) => L.id)); return new Set(legs.filter((L) => !u.has(L.id)).map((L) => L.id)); };

// two top tabs (Thomas, 2026-12-22, as NFL): Parlays = the slips the board suggests for each tip-off window (board/site/sugwin.js);
// Research = everything else (games, stats, Build your own, simulation, Model record)
const TOP = [['parlays', 'Parlays'], ['research', 'Research']];
try { state.top = localStorage.getItem('nba-top') === 'research' ? 'research' : 'parlays'; } catch (e) { state.top = 'parlays'; }
if (!D.sug || !window.GGW) state.top = 'research';
function setTop(k) { state.top = k; try { localStorage.setItem('nba-top', k); } catch (e) {} }
function header() {
  $('eyebrow').textContent = `NBA · ${D.dayLabel}`;
  $('lede').textContent = state.top === 'parlays' ? `Suggested parlays for each tip-off window tonight, built from the likeliest bets at ${BK} that are still fairly priced.` : 'Tonight\'s game lines and player points, rebounds, assists and threes at ' + BK + '. Chances are the book\'s own; the model projects each player and flags injury and role news. Open a player for his game log, or build a parlay of the likeliest legs.';
  const t = $('tabs'); t.innerHTML = ''; t.classList.add('top');
  if (D.sug && window.GGW) TOP.forEach(([k, label]) => { const b = el('button', 'tab', label); b.type = 'button'; b.setAttribute('role', 'tab'); b.setAttribute('aria-selected', state.top === k); b.onclick = () => { if (state.top === k) return; setTop(k); render(); window.scrollTo({ top: 0 }); }; t.append(b); });
  const sub = $('subtabs') || t; if (sub !== t) sub.innerHTML = '';
  if (state.top !== 'research') return;
  TABS.forEach(([k, label]) => { const b = el('button', 'tab', k === 'parlay' ? 'Build your own' : label); b.type = 'button'; b.setAttribute('role', 'tab'); b.setAttribute('aria-selected', state.tab === k); b.onclick = () => { state.tab = k; render(); }; sub.append(b); });
}
function boardParlays() {
  for (const id of ['games', 'bar', 'legend']) { const x = $(id); if (x) x.style.display = 'none'; }
  $('foot').textContent = '';
  GGW.parlays($('board'), { sport: 'nba', sug: D.sug, games: D.games || [], leg: (L) => LEG[L.id] || null, label: (L) => legLabel(L), book: BK,
    link: (ls) => (window.slipLink ? window.slipLink(BK, ls) : null), rerender: render,
    active: D.winrec ? { slips: D.winrec.slips, pending: D.live && D.live.pending, names: D.winrec.names } : null,   // Live now: started slips with progress bars
    edit: (ids) => { slip = ids.slice(); sugIdx = -1; saveSlip(); setTop('research'); state.tab = 'parlay'; render(); window.scrollTo({ top: 0 }); } });
}

function strip() {
  const s = $('games'); s.innerHTML = '';
  s.style.display = state.tab === 'record' || state.tab === 'parlay' || state.tab === 'sim' ? 'none' : '';
  const mk = (id, m, sub, g) => {
    const b = el('button', 'game'); b.setAttribute('aria-pressed', state.game === id);
    if (g && window.GGT) { b.classList.add('tg'); b.setAttribute('aria-label', `${g.away} at ${g.home}, ${sub}`); b.append(GGT.chip('nba', g.away, g.home), el('span', 't', sub)); }
    else b.append(el('span', 'm', m), el('span', 't', sub));
    b.onclick = () => { state.game = id; render(); }; s.append(b);
  };
  mk('all', 'All games', `${D.games.length} tonight`);
  D.games.forEach((g) => mk(g.game, g.game, g.tip, g));
}

function bar() {
  const show = STATS.some(([k]) => k === state.tab);
  $('bar').style.display = show ? '' : 'none'; $('legend').style.display = show ? '' : 'none';
  if (!show) return;
  const pos = $('pos'); pos.innerHTML = '';
  [['all', 'All'], ['G', 'Guards'], ['F', 'Forwards'], ['C', 'Centers']].forEach(([k, l]) => { const b = el('button', null, l); b.setAttribute('aria-pressed', state.pos === k); b.onclick = () => { state.pos = k; render(); }; pos.append(b); });
  const so = $('sort');
  if (!so.options.length) {
    [['edge', 'Best edge'], ['proj', 'Projection'], ['chance', 'Highest chance'], ['name', 'Name']].forEach(([k, l]) => so.append(new Option(l, k)));
    so.onchange = () => { state.sort = so.value; render(); };
    $('q').oninput = (e) => { state.q = e.target.value.toLowerCase(); render(); };
  }
  so.value = state.sort;
  const lg = $('legend'); lg.innerHTML = '';
  const i1 = el('i'); i1.style.cssText = 'width:22px;height:8px;background:var(--bar);border-radius:3px';
  const i2 = el('i'); i2.style.cssText = 'width:3px;height:12px;background:var(--turf)';
  const i3 = el('i'); i3.style.cssText = 'width:2px;height:14px;background:var(--tick)';
  [[i1, 'Likely range (10th to 90th percentile)'], [i2, 'Projection'], [i3, BK + ' line']].forEach(([i, t]) => { const s = el('span'); s.append(i, t); lg.append(s); });
}

function bestSide(pr) {
  const c = [pr.over, pr.under].filter(Boolean);
  if (!c.length) return null;
  return c.reduce((a, b) => (b.edge > a.edge ? b : a));
}

function propRows(k) {
  let ps = D.players.filter((p) => p.props[k]);
  if (state.game !== 'all') ps = ps.filter((p) => p.game === state.game);
  if (state.pos !== 'all') ps = ps.filter((p) => p.pos === state.pos);
  if (state.q) ps = ps.filter((p) => (p.name + ' ' + p.team).toLowerCase().includes(state.q));
  if (hasProps) ps = ps.filter((p) => p.props[k].line != null);
  const key = { edge: (p) => -((bestSide(p.props[k]) || {}).edge ?? -99), proj: (p) => -p.props[k].proj, chance: (p) => -((bestSide(p.props[k]) || ALT_OF[p.id + '|' + k] || {}).p ?? 0), name: (p) => p.name };
  const f = key[state.sort] || key.proj;
  return ps.sort((a, b) => { const x = f(a), y = f(b); return x < y ? -1 : x > y ? 1 : 0; });
}

function meter(pr) {
  const max = Math.max(pr.hi, pr.line || 0) * 1.12 || 1;
  const m = el('div', 'meter'); const tr = el('div', 'track');
  const r = el('div', 'range'); r.style.left = (pr.lo / max * 100) + '%'; r.style.width = ((pr.hi - pr.lo) / max * 100) + '%';
  const mk = el('div', 'mark'); mk.style.left = (pr.proj / max * 100) + '%';
  tr.append(r, mk);
  if (pr.line != null) { const ln = el('div', 'line'); ln.style.left = (pr.line / max * 100) + '%'; tr.append(ln); }
  const l = el('div', 'l'); const a = el('span'); a.append(el('b', null, pr.proj.toFixed(1)), document.createTextNode(' proj'));
  l.append(a, el('span', null, pr.line != null ? `line ${pr.line}` : `${pr.lo.toFixed(0)}–${pr.hi.toFixed(0)}`));
  m.append(tr, l); return m;
}

function boardProps(k) {
  const B = $('board'); B.innerHTML = '';
  const rows = propRows(k);
  $('count').textContent = `${rows.length} players`;
  const col = el('div', 'col');
  const h = el('div', 'colhead'); h.append(el('h2', null, SL[k]), el('span', null, hasProps ? 'Likelier side and ' + BK + ' price' : 'Likeliest alt line at ' + BK));
  col.append(h);
  if (!rows.length) col.append(el('div', 'empty', 'No players match.'));
  rows.forEach((p) => {
    const pr = p.props[k]; const best = bestSide(pr);
    const row = el('div', 'row');
    const who = el('div', 'who'); const nb = el('button', 'namebtn', p.name); nb.onclick = () => openLog(p, k);
    who.append(nb, el('span', 's', `${p.team} ${p.pos} vs ${p.opp} · ${p.mpg} min${p.boost ? ' · bigger role with ' + p.boost + ' out' : ''}${p.flags.length ? ' · ' + p.flags.join('; ') : ''}`));
    const price = el('div', 'price');
    if (best) {
      const side = best === pr.over ? 'Over' : 'Under';
      const sd = el('span', 'side ' + side.toLowerCase(), `${side} ${pr.line}`);
      price.append(sd, el('span', 'o', fmt(best.price)), el('span', 'e ' + (best.edge > 0 ? 'pos' : 'neg'), `${pct(best.p)} · edge ${sgn(best.edge)}`));
      if (best.ai != null && window.GGAI) { const t = GGAI.tag(best.ai, best.pm, 'model alone'); if (t) price.append(t); }   // AI read, shadow mode
      const L = LEG[best.id];
      if (L && L.cat === 'Value') price.append(el('span', 'pill value', 'Value'));
    } else {
      const A = ALT_OF[p.id + '|' + k];
      if (A) { price.append(el('span', 'side over', A.label.replace(p.name + ' ', '')), el('span', 'o', fmt(A.price)), el('span', 'e', pct(A.p))); price.append(addBtn(A.id)); }
      else price.append(el('span', 'o dim', pr.proj.toFixed(1)), el('span', 'e dim', `avg ${p.avg[k] ?? '—'}`));
    }
    const mt = meter(pr);
    if (window.GGP && p.log && p.log.length) {   // last 8 games against the shown line (Thomas, 2026-12-04)
      const sl = best ? { line: pr.line, side: best === pr.over ? 'Over' : 'Under' } : (() => { const A = ALT_OF[p.id + '|' + k]; return A && A.line != null ? { line: Number(A.line), side: A.side || 'Over' } : null; })();
      const f = k === 'saves' ? 'sv' : k;
      const sp = sl && GGP.strip(p.log.slice().reverse().map((x) => x[f] ?? null), sl.line, sl.side, { allLbl: `Last ${p.log.length}` });
      if (sp) mt.append(sp);
    }
    row.append(who, mt, price); col.append(row);
  });
  B.append(col);
  $('foot').textContent = hasProps ? `Props from ${BK}, pulled ${D.propsTaken || ''}. Chance = ${BK}’${/s$/.test(BK) ? '' : 's'} no-vig chance. Edge = chance minus the price's break-even, in points.` :
    `Main over/under lines aren't pulled (saves credits); each player shows his likeliest alt line that a Most likely to hit slip would use (60%+, -400 or longer), pulled ${D.altTaken || '—'}. Chance = the book's price with about 6% margin taken out. Projections are the model's.`;
}

function boardGames() {
  const B = $('board'); B.innerHTML = '';
  const wrap = el('div', 'gcards');
  let gs = D.games; if (state.game !== 'all') gs = gs.filter((g) => g.game === state.game);
  if (!gs.length) wrap.append(el('div', 'empty', 'No games on this slate.'));
  gs.forEach((g) => {
    const c = el('div', 'col gcard');
    if (window.GGT) c.append(GGT.mu('nba', g.away, g.home, { mid: GGT.when(g.tip) }));
    else { const h = el('div', 'colhead'); h.append(el('h2', null, g.game), el('span', null, g.tip)); c.append(h); }
    const pj = el('div', 'proj');
    const fav = g.margin >= 0 ? `${g.home} by ${g.margin.toFixed(1)}` : `${g.away} by ${(-g.margin).toFixed(1)}`;
    [[fav, 'Model margin'], [g.total.toFixed(1), 'Model total'], [g.spread != null ? `${g.home} ${sgn(g.spread)}` : '—', BK + ' spread'], [g.line_total ?? '—', BK + ' total'], [`#${g.rank_away} / #${g.rank_home}`, 'Rating rank, away / home']].forEach(([v, k]) => { const d = el('div'); d.append(el('b', null, v), el('span', null, k)); pj.append(d); });
    c.append(pj);
    if (g.legs.length) {
      const tw = el('div', 'tablewrap'); const t = el('table', 'res');
      const hr = el('tr'); ['Bet', BK === 'DraftKings' ? 'DK' : BK === 'Fanatics' ? 'FAN' : BK, 'Chance', 'Edge', ''].forEach((x, i) => hr.append(el('th', i ? 'num' : null, x))); t.append(hr);
      g.legs.map((id) => LEG[id]).forEach((L) => {
        const tr = el('tr'); if (L.cat === 'Value') tr.className = 'hl';
        tr.append(el('td', null, `${L.kind}: ${L.label}`), el('td', 'num', fmt(L.price)), el('td', 'num', pct(L.p)), el('td', 'num ' + (L.edge > 0 ? 'pos' : 'neg'), sgn(L.edge)));
        const td = el('td', 'num'); td.append(addBtn(L.id)); tr.append(td); t.append(tr);
      });
      tw.append(t); c.append(tw);
    } else c.append(el('div', 'outs', BK + ' lines not posted yet.'));
    const outs = [...g.out_away.map((o) => `${g.away}: ${o.name}`), ...g.out_home.map((o) => `${g.home}: ${o.name}`)];
    c.append(el('div', 'outs', D.injuries ? (outs.length ? `Out tonight (ESPN injury report): ${outs.join(', ')}.` : 'No regulars listed out.') : (outs.length ? `Sat out their last game: ${outs.join(', ')}. Check the injury report.` : 'No regulars sat out either team\'s last game.')));
    wrap.append(c);
  });
  B.append(wrap);
  const bt = D.backtest;
  $('foot').textContent = `Game chances are ${BK}’${/s$/.test(BK) ? '' : 's'} no-vig chances; the model margin and total are shown for reference only, because the model has not beaten the line (${bt.rows ? Math.round(bt.rows[0].ats * 1000) / 10 + '% against the spread over ' + bt.games + ' games' : 'see Model record'}). Lines pulled ${D.taken || '—'}. Box scores through ${D.through}.`;
}

function addBtn(id) {
  const on = slip.includes(id);
  const b = el('button', 'add' + (on ? ' on' : ''), on ? 'Added' : 'Add');
  b.onclick = () => { slip = on ? slip.filter((x) => x !== id) : slip.concat(id); sugIdx = -1; saveSlip(); render(); };
  return b;
}

function boardParlay() {
  const B = $('board'); B.innerHTML = '';
  const cols = el('div', 'cols pl');
  const list = el('div', 'col');
  const h = el('div', 'colhead'); h.append(el('h2', null, 'Legs'), el('span', null, 'Ranked by chance to hit, ' + BK + ' prices')); list.append(h);
  const ctl = el('div', 'plctl');
  const q = el('input'); q.type = 'search'; q.placeholder = 'Search legs'; q.value = state.pq; q.oninput = (e) => { state.pq = e.target.value.toLowerCase(); drawList(); };
  const kl = el('span', 'dim seglab', 'Markets: tap one or more');
  const kinds = el('div', 'seg'); kinds.setAttribute('aria-label', 'Markets (pick one or more)');
  [['all', 'All']].concat(MKTS.map((k) => [k, k])).forEach(([k, l]) => {
    const b = el('button', null, l); b.setAttribute('aria-pressed', k === 'all' ? !KINDS.size : KINDS.has(k));
    b.onclick = () => {
      if (k === 'all') KINDS.clear(); else if (KINDS.has(k)) KINDS.delete(k); else KINDS.add(k);
      try { localStorage.setItem('nba-kinds', JSON.stringify([...KINDS])); } catch (e) {}
      sizesFor(); if (!legCount) legCount = BEST || 1; setSize(legCount); sugIdx = -1; render();
    };
    kinds.append(b);
  });
  const mins = el('div', 'seg'); [[0.25, '25%+'], [0.4, '40%+'], [0.55, '55%+']].forEach(([k, l]) => { const b = el('button', null, l); b.setAttribute('aria-pressed', state.pmin === k); b.onclick = () => { state.pmin = k; render(); }; mins.append(b); });
  ctl.append(q, kl, kinds, mins); list.append(ctl);
  const pl = el('div', 'pllist'); list.append(pl);
  function drawList() {
    pl.innerHTML = '';
    let ls = D.legs.filter((l) => l.p >= state.pmin && GG.shown(l));
    ls = ls.filter(kindOk);
    if (state.pq) ls = ls.filter((l) => (l.label + ' ' + l.game).toLowerCase().includes(state.pq));
    ls.sort((a, b) => nbaLikely(b) - nbaLikely(a) || b.p - a.p);
    if (!ls.length) pl.append(el('div', 'empty', 'No legs match.'));
    const row = (L) => {
      const r = el('div', 'leg'); const who = el('div', 'who');
      who.append(legLabel(L, 'n'), tx('span', 's', `${L.kind} · `, L.game, `${L.flags.length ? ' · ' + L.flags.join('; ') : ''}${shopTxt(L)}`));
      const sb = el('div', 'sidebox'); sb.append(el('span', 'o', fmt(L.price)), el('span', 'e ' + (L.edge > 0 ? 'pos' : 'neg'), `${pct(L.p)} · ${sgn(L.edge)}`));
      r.append(who, sb, addBtn(L.id)); return r;
    };
    // phones and tablets: one tap-to-open section per market, so you can jump between markets without scrolling past every leg
    if (matchMedia('(max-width: 1024px)').matches) {
      const ks = MKTS.filter((k) => ls.some((L) => L.kind === k));
      ks.forEach((k) => {
        const gl = ls.filter((L) => L.kind === k), lim = GLIM[k] || 25;
        const d = el('details', 'mgrp'); d.open = OPEN.has(k) || ks.length === 1 || !!state.pq;
        const sm = el('summary'); sm.append(el('span', 'mname', k), el('span', 'dim', `${gl.length} leg${gl.length > 1 ? 's' : ''} · best ${mode === 'likely' ? pct(gl[0].p) : sgn(gl[0].edge)}`));
        d.append(sm); d.ontoggle = () => { if (d.open) OPEN.add(k); else OPEN.delete(k); };
        gl.slice(0, lim).forEach((L) => d.append(row(L)));
        if (gl.length > lim) { const m = el('button', 'lnk more', `Show more ${k} (${gl.length - lim} left)`); m.type = 'button'; m.onclick = () => { GLIM[k] = lim + 25; OPEN.add(k); drawList(); }; d.append(m); }
        pl.append(d);
      });
      return;
    }
    ls.slice(0, 200).forEach((L) => pl.append(row(L)));
  }
  drawList();
  const sl = el('div', 'col slip');
  const sh = el('div', 'colhead'); sh.append(el('h2', null, 'Slip'));
  const acts = el('span', 'acts');
  const clr = el('button', 'lnk', 'Clear'); clr.onclick = () => { slip = []; sugIdx = -1; saveSlip(); render(); };
  acts.append(clr); sh.append(acts); sl.append(sh);
  {
    const md = el('div', 'sugnav');
    md.append(el('b', null, 'Most likely to hit'));
    md.append(el('span', 'dim sugbest', 'Ranked by ' + BK + '\'s own chance: alt lines 60%+ priced -400 or longer, moneylines and main-line Overs 55%+ at -200 or longer. No threes Overs, no main-line Unders, and nobody on the injury report' + (KINDS.size ? `. Only ${[...KINDS].join(' + ')} legs (market filter).` : '.')));
    sl.append(md);
  }
  if (D.legs.length) {
    const lc = el('div', 'sugnav');
    lc.append(el('b', null, 'Legs'));
    const sel = el('select', 'legsel'); sel.setAttribute('aria-label', 'Number of legs');
    for (let k = 1; k <= MAX_PICK; k++) sel.append(new Option(sizeOpt(k), k));
    sel.value = legCount; sel.onchange = () => { setSize(+sel.value); if (SLIPS.length) loadSug(0); else { sugIdx = -1; render(); } };
    lc.append(sel);
    lc.append(el('span', 'dim sugbest', (BEST == null ? 'No leg meets the usual bar tonight' : `★ ${BEST === 1 ? 'A straight bet' : BEST + ' legs'} is the fewest that pays about what it risks`) + '. ⚠ = needs alt lines or next-best legs.'));
    sl.append(lc);
    const fw = fillWarn(); if (fw) sl.append(fw);
    const gn = GG.noteEl('nba'); if (gn) sl.append(gn);
  }
  if (SLIPS.length) {
    const nav = el('div', 'sugnav');
    const prev = el('button', 'lnk', '‹'); prev.setAttribute('aria-label', 'Previous suggestion'); prev.onclick = () => loadSug(sugIdx < 0 ? SLIPS.length - 1 : sugIdx - 1);
    const lab = el('span', 'suglab', sugIdx >= 0 ? `${legCount === 1 ? 'Straight bet' : 'Suggestion'} ${sugIdx + 1} of ${SLIPS.length}` : `${SLIPS.length} suggested parlays`);
    const next = el('button', 'lnk', '›'); next.setAttribute('aria-label', 'Next suggestion'); next.onclick = () => loadSug(sugIdx + 1);
    const shuf = el('button', 'lnk sugb', sugIdx < 0 ? 'Load suggested' : 'Shuffle');
    shuf.onclick = () => { if (sugIdx < 0 || SLIPS.length < 2) return loadSug(0); loadSug(shuffleIdx(sugIdx, SLIPS.length)); };
    nav.append(prev, lab, next, shuf); sl.append(nav);
  }
  if (saved.length || slip.length) {
    const sv = el('div', 'savedrow');
    if (slip.length) {
      const sb = el('button', 'lnk', 'Save this slip');
      sb.onclick = () => { const key = slip.slice().sort().join('|'); if (!saved.some((s) => s.legs.slice().sort().join('|') === key)) { saved.push({ name: sugIdx >= 0 ? `Suggestion ${sugIdx + 1}` : `My slip ${saved.length + 1}`, legs: slip.slice() }); saveSaved(); trackSlip(saved[saved.length - 1].name); } render(); };
      sv.append(sb);
    }
    saved.forEach((s, i) => {
      const on = s.legs.slice().sort().join('|') === slip.slice().sort().join('|');
      const c = el('button', 'chip', s.name); c.setAttribute('aria-pressed', on); c.onclick = () => { slip = s.legs.slice(); sugIdx = -1; saveSlip(); render(); };
      const x = el('button', 'x', '×'); x.setAttribute('aria-label', 'Delete ' + s.name); x.onclick = () => { saved.splice(i, 1); saveSaved(); render(); };
      const w = el('span', 'savedchip'); w.append(c, x); sv.append(w);
    });
    sl.append(sv);
  }
  const legs = slip.map((id) => LEG[id]).filter(Boolean);
  if (!legs.length) sl.append(el('div', 'empty', SLIPS.length ? 'Add legs, or load a suggested parlay. Use the arrows or Shuffle to flip between suggestions, and Save to keep one.' : 'Add legs from the list. No leg meets the Most likely to hit rule on this slate yet (alt lines come with the 2:47 PM ET pull).'));
  const box = el('div', 'slipl'), FL = fillers(legs);
  legs.forEach((L) => { const d = el('div'); const n = el('span'); n.append(legLabel(L), tx('small', null, '', L.game, ` · ${pct(L.p)}${shopTxt(L)}`)); if (FL.has(L.id)) { const m = el('small', null, L.alt ? '⚠ Alt line, added to fill the slip' : '⚠ Next-best leg, below the usual bar'); m.style.color = 'var(--gold)'; n.append(m); } { const t = LineEdit.tag(L); if (t) n.append(t); n.append(LineEdit.btn(L)); } const x = el('button', 'x', '×'); x.setAttribute('aria-label', 'Remove'); x.onclick = () => { slip = slip.filter((i) => i !== L.id); sugIdx = -1; saveSlip(); render(); }; d.append(n, el('span', 'num', fmt(L.price)), x); box.append(d); });
  if (legs.length) {
    sl.append(box);
    { const bn = LineEdit.banner(); if (bn) sl.append(bn); }
    const pInd = legs.reduce((a, l) => a * l.p, 1), sim = simOf(legs), p = sim ? sim.p : pInd, d = legs.reduce((a, l) => a * dec(l.price), 1), ev = p * d - 1;
    const simd = sim && sim.groups.length, sgOf = Object.fromEntries(((sim && sim.groups) || []).map((x) => [x.game, x]));
    const st = el('div', 'stats pad');
    [[pct(p), simd ? `Hit chance (simulated; ${pct(pInd)} if independent)` : 'Hit chance'], [fmt(toAm(d)), 'Payout'], [sgn(Math.round(ev * 100)) + '%', 'Expected value']].forEach(([v, k]) => { const s = el('div', 'stat'); s.append(el('b', null, v), el('span', null, k)); st.append(s); });
    sl.append(st);
    // betslip link at the board's book (share.js slipLink), so the slip opens in Fanatics or DraftKings ready to place
    const lk = window.slipLink ? window.slipLink(BK, legs.filter((l) => !started(l.game))) : { n: 0, url: null };
    const dk = el('div', 'dkrow');
    if (lk.url) {
      const a = el('a', 'lnk sugb dkbtn', lk.n === legs.length ? `Open in ${BK}` : `Open ${lk.n} of ${legs.length} legs in ${BK}`);
      a.href = lk.url; a.target = '_blank'; a.rel = 'noopener';
      dk.append(a, el('span', 'dim', lk.n === legs.length ? `Loads these legs into your ${BK} betslip. Sign in, check the prices, and place it.` : `The other legs have no ${BK} link (game started, or none on this pull); add them by hand.`));
    } else dk.append(el('span', 'dim', `No ${BK} link for these legs yet: links come with the next odds pull.`));
    sl.append(dk);
    // Share (Thomas, 2026-11-19): a compact card of the slip for a screenshot or a text (board/site/share.js)
    const shr = el('div', 'dkrow'), shb = el('button', 'lnk sugb', 'Share slip'); shb.type = 'button';
    shb.onclick = () => window.shareSlip && window.shareSlip({ title: `NBA · ${legs.length === 1 ? 'straight bet' : legs.length + '-leg parlay'}`,
      legs: legs.map((l) => ({ label: l.label, sub: l.game, odds: fmt(l.price), tag: [FL.has(l.id) ? '⚠ ' + fillTag(l) : '', LineEdit.shareTag(l)].filter(Boolean).join(' · ') })),
      odds: fmt(toAm(d)), chance: pct(p), pays: '$' + (GG.unit() * d).toFixed(2),
      warn: FL.size ? `⚠ ${fillWords(legs.filter((l) => FL.has(l.id)))} added to fill the slip` : '' });
    shr.append(shb, el('span', 'dim', 'A compact card of this slip to screenshot or send to a friend.')); sl.append(shr);
    const games = {}; legs.forEach((l) => { games[l.game] = (games[l.game] || 0) + 1; });
    const warns = [];
    Object.entries(games).filter(([, n]) => n > 1).forEach(([g, n]) => {
      const bad = legs.filter((l) => l.game === g && NO_SGP.has(l.kind));
      const x = sgOf[g], r = x ? x.p / Math.max(1e-9, x.pInd) : 1;
      warns.push(['warn', `${n} legs from ${g}: ${x ? `the game simulation puts them at ${pct(x.p)} to all hit, ${r >= 1.05 ? 'more than' : r <= 0.95 ? 'less than' : 'about the same as'} the ${pct(x.pInd)} from multiplying them. ` : ''}${BK} prices same-game legs together, so the real payout differs from the legs multiplied.`]);
    });
    legs.filter((l) => started(l.game)).forEach((l) => warns.push(['bad', `${l.game} has started: the books have pulled their pregame lines, so ${l.label} won't load. Swap it out.`]));
    { const fa = legs.filter((l) => FL.has(l.id) && l.alt), fb = legs.filter((l) => FL.has(l.id) && !l.alt);
      if (fa.length) warns.push(['warn', `Alt lines, added to reach ${nLegs(legCount)}: ${fa.map((l) => l.label).join(', ')}. Likelier to hit, but they pay less and aren't the board's usual picks.`]);
      if (fb.length) warns.push(['warn', `Next-best legs, added to reach ${nLegs(legCount)}: ${fb.map((l) => l.label).join(', ')}. They miss the usual bar for ${mode === 'likely' ? 'Most likely to hit' : 'Best value'}.`]); }
        legs.filter((l) => l.flags.length).forEach((l) => warns.push(['warn', `${l.label}: ${l.flags.join('; ')}.`]));
    const good = !warns.some((w) => w[0] === 'bad') && p >= 0.5;
    const v = el('div', 'verdict ' + (good ? 'good' : ev > -0.1 ? 'warn' : 'bad'));
    v.append(el('b', null, p >= 0.5 && good ? 'Likelier to hit than not' : p >= 0.3 ? 'Fair chance' : 'Long shot'), el('span', null, `${legs.length} leg${legs.length > 1 ? "s" : ""}. ${simd ? 'Same-game legs use the game simulation; different games multiply.' : 'Legs from different games are independent, so the chance multiplies them.'}`));
    sl.append(v);
    if (warns.length) { const ul = el('ul', 'warns'); warns.forEach(([c, t]) => ul.append(el('li', c, t))); sl.append(ul); }
  }
  cols.append(list, sl); B.append(cols);
  $('foot').textContent = 'Chances are ' + BK + '\'s own (no model): an alt line\'s chance is its price with about 6% margin taken out, a main line\'s comes from both sides\' prices. In live grading those chances matched how often legs hit (alt rungs the book put at 70-80% hit 76%), and they include the book\'s cut, so expect to lose a few percent of each stake over time. Legs from the same game use the game simulation (2,889 past games); different games multiply. ★ marks the fewest legs whose top suggestion pays about even money (-110 or longer), so the slip doesn\'t risk much more than it pays. Your slip is saved in this browser.';
}

function boardRecord() {
  const B = $('board'); B.innerHTML = '';
  const M = recordMenus({ sport: 'nba', src: D.live, rerender: boardRecord,
    views: [['all', 'Everything'], ['bets', 'Bets'], ['parlays', 'Parlays'], ['chance', 'Chance check'], ['sim', 'Simulation'], ['tests', 'Backtests']] });
  B.append(M.bar);
  if (D.winrec && window.GGW && M.show('parlays')) B.append(GGW.record(D.winrec, M.period, M.label, 'nba'));   // the Parlays tab's slips (daywin.py)
  const LV = M.rep;
  if (M.show('sim') && (M.view === 'sim' || (D.live && (D.live.sim || []).length))) B.append(renderSimRecord((D.live || {}).sim, { sport: 'nba', period: M.period, label: M.label }));
  if (window.GGAI && !M.period && M.view === 'all') B.append(GGAI.card(D.aiRecord, D.aiOn));   // AI read shadow record
  if (LV && (LV.cal_sections || []).length && M.show('chance')) { const cw = renderCalibration(LV.cal_sections); cw.style.marginBottom = '8px'; B.append(cw); }
  const bt = D.backtest;
  const lv = LV;
  const fmtp = (x) => x == null ? '—' : (x * 100).toFixed(1) + '%';
  const liveRows = lv ? lv.groups.concat(lv.by_kind || []).filter((g) => g.bets || g.clv_n) : [];
  if (liveRows.length && M.show('bets')) {
    const c = el('div', 'col'); const h = el('div', 'colhead'); h.append(el('h2', null, 'Live record'), el('span', null, `${lv.days.length} slate${lv.days.length > 1 ? 's' : ''} logged`)); c.append(h);
    const tw = el('div', 'tablewrap'); const t = el('table', 'res'); const hr = el('tr');
    ['Group', 'Bets', 'W-L', 'Hit', 'Expected', 'Units', 'ROI', 'Beat close', 'Lost to close'].forEach((x, i) => hr.append(el('th', i ? 'num' : null, x))); t.append(hr);
    liveRows.forEach((g) => { const tr = el('tr'); [g.group, g.bets, `${g.won}-${g.lost}`, g.bets ? fmtp(g.hit) : '—', fmtp(g.exp_hit), g.bets ? sgn(g.units) : '—', g.bets ? sgn(Math.round(g.roi * 1000) / 10) + '%' : '—',
      g.clv_n ? fmtp(g.beat) : '—', g.clv_n ? fmtp(g.lost_clv) : '—'].forEach((x, i) => tr.append(el('td', i ? 'num' : null, String(x)))); t.append(tr); });
    tw.append(t); c.append(tw);
    c.append(el('p', 'note logfoot', 'Every priced leg is logged when the board is built (2:47 PM ET, and again before tip-off with fresh injury news; the last board before the first tip is graded) at the board\'s price (DraftKings until Nov 18, Fanatics first from Nov 24), 1 unit per leg; players who sit are void. Beat close = DraftKings moved its line toward our side by tip-off, or kept the line and raised our side\'s chance by half a point or more. Beating the close more often than losing to it is the earliest sign of a real edge; results take hundreds of bets to mean much. Model 3+ pts above book (shadow) = legs where our own model rated the leg at least 3 points above the book\'s no-vig chance, counted from Nov 24 against every unflagged leg since then; a test only, suggestions don\'t use it yet.'));
    c.style.marginBottom = '16px'; B.append(c);
  }
  const pz = lv && lv.parlays && lv.parlays.groups.filter((g) => g.bets);
  if (M.period && !liveRows.length && !(pz && pz.length)) B.append(el('div', 'empty', `Nothing graded for ${M.label} yet.`));
  const PH = D.live && D.live.parlay_hist;   // the Parlays view: every past slip leg by leg (head.html renderParlayHist; Thomas, 2026-12-04)
  if (PH && M.show('parlays')) B.append(renderParlayHist(PH, { sport: 'nba', period: M.period, label: M.label }));
  else if (pz && pz.length && M.show('parlays')) {
    const c = el('div', 'col'); const h = el('div', 'colhead'); h.append(el('h2', null, 'Suggested parlays'), el('span', null, `${lv.parlays.days.length} slate${lv.parlays.days.length > 1 ? 's' : ''} logged`)); c.append(h);
    const tw = el('div', 'tablewrap'); const t = el('table', 'res'); const hr = el('tr');
    ['Parlays', 'Count', 'W-L', 'Hit', 'Expected', 'Units', 'ROI'].forEach((x, i) => hr.append(el('th', i ? 'num' : null, x))); t.append(hr);
    pz.forEach((g) => { const tr = el('tr'); [g.group, g.bets, `${g.won}-${g.lost}`, fmtp(g.hit), fmtp(g.exp_hit), sgn(g.units), sgn(Math.round(g.roi * 1000) / 10) + '%'].forEach((x, i) => tr.append(el('td', i ? 'num' : null, String(x)))); t.append(tr); });
    tw.append(t); c.append(tw); c.append(el('p', 'note logfoot', 'Each day\'s suggested parlays are saved when the board is built, for every leg count (up to 6 suggestions each a day), and graded as whole parlays at the board\'s prices, 1 unit each. From Nov 24 Most likely to hit ranks legs by the book\'s own chance (before, model-driven legs went 3-39 as 3-leg parlays). A parlay loses if any leg loses; pushed or voided legs drop out. Expected is the chance the board gave the parlays.'));
    c.style.marginBottom = '16px'; B.append(c);
  }
  if (!M.show('tests')) { $('foot').textContent = 'Every priced leg is graded at the price the board showed, 1 unit per leg. Grading uses free box scores, so it costs no odds credits.'; return; }
  if (!bt.rows) { B.append(el('div', 'empty', 'No backtest yet.')); return; }
  const tiles = el('div', 'tiles');
  const r0 = bt.rows[0];
  [[`${(r0.ats * 100).toFixed(1)}%`, 'Against the spread', `${r0.ats_n} games, ${bt.seasons}. Break-even is 52.4%.`],
   [`${(r0.tot * 100).toFixed(1)}%`, 'Totals', `${r0.tot_n} games with a listed total`],
   [`${bt.mae_model} vs ${bt.mae_line}`, 'Margin error, model vs line', 'Average miss in points; lower is better']].forEach(([b, k, s]) => { const t = el('div', 'tile'); t.append(el('span', 'k', k), el('span', 'big', b), el('span', 's', s)); tiles.append(t); });
  B.append(tiles);
  const mk = (title, head, rows) => { const c = el('div', 'col'); c.style.marginTop = '16px'; const h = el('div', 'colhead'); h.append(el('h2', null, title)); c.append(h); const tw = el('div', 'tablewrap'); const t = el('table', 'res'); const hr = el('tr'); head.forEach((x, i) => hr.append(el('th', i ? 'num' : null, x))); t.append(hr); rows.forEach((r) => { const tr = el('tr'); r.forEach((x, i) => tr.append(el('td', i ? 'num' : null, x))); t.append(tr); }); tw.append(t); c.append(tw); B.append(c); };
  mk('Game picks by edge size', ['Model edge', 'Spread picks', 'Hit', 'Total picks', 'Hit'], bt.rows.map((r) => [`${r.edge}+ pts`, r.ats_n, (r.ats * 100).toFixed(1) + '%', r.tot_n, (r.tot * 100).toFixed(1) + '%']));
  if (bt.props) {
    mk('Prop projections: average miss', ['Stat', 'Model', 'Season avg', 'Last 10'], bt.props.mae.map((r) => [r.stat, r.model, r.season_avg, r.last10]));
    mk('Prop leans vs a stand-in line (2025-26)', ['Stat', 'Leans', 'Predicted', 'Hit', 'Share overs'], bt.props.cal.map((r) => [r.stat, r.n, pct(r.pred), pct(r.hit), pct(r.overs)]));
  }
  $('foot').textContent = 'Every test fits the model only on games before the day it predicts. Game lines are ESPN\'s listed lines (DraftKings from 2025-26, consensus before). There are no historical prop lines in our data, so prop leans are tested against each player\'s season average rounded to the half point; real DraftKings lines are sharper, so expect less than the hit rate shown. Most leans are Unders because scoring is right-skewed.';
}

// a leg's label, tappable to open the player's game log when the leg is a player prop
function legLabel(L, cls) {
  const pl = L.pid ? D.players.find((x) => x.id === L.pid) : null;
  if (!pl) return el('span', cls, L.label);
  const b = el('button', (cls ? cls + ' ' : '') + 'namebtn', L.label); b.type = 'button'; b.title = 'Game log';
  b.onclick = (e) => { e.stopPropagation(); openLog(pl, L.stat || L.market, L); }; return b;
}
// the side the popup colors for: a parlay leg's own side and line, else the board's lean on the main line.
// Green = the game supports that side (Thomas, 2026-11-17); no lean -> plain over-the-line coloring.
function logSide(pr, leg) {
  if (leg && leg.side && leg.line != null) return { line: Number(leg.line), side: leg.side };
  if (!pr || pr.line == null) return { line: null, side: null };
  const b = bestSide(pr);
  return { line: pr.line, side: b ? (b === pr.under ? 'Under' : 'Over') : null };
}
const sideHit = (v, s) => (s.side === 'Under' ? v < s.line : v > s.line);
const sideNote = (s, stat) => (s.side ? `Green marks games that would have hit tonight's ${s.side} ${s.line}${stat ? ' ' + stat : ''}.` : `Green marks games over tonight's ${stat ? stat + ' ' : ''}line of ${s.line}.`);

// tonight's board lines for one of his stats (main over/under and alt rungs), for the player card
function cardLines(pid, mk) {
  return D.legs.filter((l) => l.pid === pid && (l.stat || l.market) === mk && l.line != null && l.side)
    .map((l) => ({ line: Number(l.line), side: l.side, p: l.p, price: (l.offers && l.offers[BK] != null ? l.offers[BK] : l.book === BK ? l.price : null), alt: !!l.alt }))
    .sort((a, b) => (a.alt - b.alt) || a.line - b.line || (a.side === 'Over' ? -1 : 1));
}
const oppAbbr = (o) => String(o || '').replace(/^(vs|@)\s*/, '');
// Player card (board/site/player.js, Thomas 2026-12-04): bars by game, his lines tonight, game log and shot chart.
// The old panel below is the fallback if player.js did not load.
function nbaCard(p, k, leg) {
  const g = p.log.slice().reverse();
  const mkts = [['pts', 'Points', 'points'], ['reb', 'Rebounds', 'rebounds'], ['ast', 'Assists', 'assists'], ['fg3m', 'Threes', 'threes'], ['pra', 'Pts+Reb+Ast', 'pts+reb+ast'], ['m', 'Minutes', 'minutes']]
    .map(([key, label, unit]) => ({ key, label, unit, step: key === 'pra' || key === 'pts' || key === 'm' ? 2 : 1, line: p.props[key] && p.props[key].line, games: g.map((x) => ({ lbl: oppAbbr(x.o), key: x.d, v: x[key] ?? null })) }));
  const S = logSide(p.props[k], leg);
  const extra = [];
  if (p.flags.length) extra.push(el('div', 'loghit', p.flags.join('; ')));
  if (window.GGAI) {   // AI read (shadow mode): minutes it would change, and its chances
    const ai = STATS.map(([s2, l]) => { const pr = p.props[s2]; if (!pr) return ''; const sd = [pr.over && pr.over.ai != null ? `O ${pct(pr.over.ai)} (model ${pct(pr.over.pm)})` : '', pr.under && pr.under.ai != null ? `U ${pct(pr.under.ai)} (model ${pct(pr.under.pm)})` : ''].filter(Boolean).join(', '); return sd ? `${l} ${sd}` : ''; }).filter(Boolean).join(', ');
    const n = GGAI.note(p.ai ? `${p.ai} Minutes with it: ${p.ai_min}.${ai ? ' AI chance vs the props model alone: ' + ai + '.' : ''} Testing only, the chance used is unchanged.` : '', (D.aiNotes || {})[p.game]);
    if (n) extra.push(n);
  }
  const pr = p.props[k];
  GGP.open({
    sport: 'nba', name: p.name, team: p.team, pos: p.pos, sub: `${p.pos} · ${p.game} · ${p.gp} games · ${p.mpg} min lately${pr ? ` · proj ${pr.proj} ${SL[k].toLowerCase()}` : ''}`,
    extra, markets: mkts, cur: k, line: S.line, side: S.side || 'Over', lines: (mk) => cardLines(p.id, mk), book: BK,
    table: { cols: [['Date'], ['Opp'], ['Min', 'm'], ['Pts', 'pts'], ['Reb', 'reb'], ['Ast', 'ast'], ['3PM', 'fg3m'], ['PRA', 'pra']], rows: p.log.map((x) => [x.d, x.o, x.m, x.pts, x.reb, x.ast, x.fg3m, x.pra]) },
    allLbl: `Last ${g.length}`, spray: { id: p.id, team: p.team }, sprayLbl: 'Shot chart',
    foot: `Bars: his last ${g.length} games; green = that game would have hit the chosen side. Board chance is ${BK}'s own no-vig chance, the one the page uses. Shot chart from ESPN play-by-play (field goals only).`,
  });
}
function openLog(p, k, leg) {
  if (window.GGP) return nbaCard(p, k, leg);
  const ov = el('div', 'overlay'); ov.onclick = (e) => { if (e.target === ov) ov.remove(); };
  const pn = el('div', 'logpanel'); pn.setAttribute('role', 'dialog'); pn.setAttribute('aria-label', p.name + ' game log');
  const h = el('div', 'loghead'); const t = el('div'); t.append(el('h2', null, p.name), el('div', 'dim', `${p.team} ${p.pos} · ${p.gp} games this season · ${p.mpg} min lately`));
  const x = el('button', 'x', '×'); x.setAttribute('aria-label', 'Close'); x.onclick = () => ov.remove(); h.append(t, x); pn.append(h);
  const chips = el('div', 'lchips');
  STATS.forEach(([s, l]) => { const pr = p.props[s]; if (!pr) return; chips.append(el('span', 'pill likely', `${l}: proj ${pr.proj}${pr.line != null ? ' · line ' + pr.line : ''} · avg ${p.avg[s] ?? '—'}`)); });
  pn.append(chips);
  if (p.flags.length) pn.append(el('div', 'loghit', p.flags.join('; ')));
  if (window.GGAI) {   // AI read (shadow mode): minutes it would change, and its chances
    const ai = STATS.map(([s2, l]) => { const pr = p.props[s2]; if (!pr) return ''; const sd = [pr.over && pr.over.ai != null ? `O ${pct(pr.over.ai)} (model ${pct(pr.over.pm)})` : '', pr.under && pr.under.ai != null ? `U ${pct(pr.under.ai)} (model ${pct(pr.under.pm)})` : ''].filter(Boolean).join(', '); return sd ? `${l} ${sd}` : ''; }).filter(Boolean).join(', ');
    const n = GGAI.note(p.ai ? `${p.ai} Minutes with it: ${p.ai_min}.${ai ? ' AI chance vs the props model alone: ' + ai + '.' : ''} Testing only, the chance used is unchanged.` : '', (D.aiNotes || {})[p.game]);
    if (n) pn.append(n);
  }
  const tw = el('div', 'tablewrap'); const tb = el('table', 'res log');
  const hr = el('tr'); ['Date', 'Opp', 'Min', 'Pts', 'Reb', 'Ast', '3PM', 'PRA'].forEach((c, i) => hr.append(el('th', i > 1 ? 'num' : null, c))); tb.append(hr);
  const S = logSide(p.props[k], leg);
  p.log.forEach((g) => { const tr = el('tr'); [g.d, g.o, g.m, g.pts, g.reb, g.ast, g.fg3m, g.pra].forEach((v, i) => { const keyc = ['', '', '', 'pts', 'reb', 'ast', 'fg3m', 'pra'][i]; tr.append(el('td', (i > 1 ? 'num' : '') + (keyc === k && S.line != null && v != null ? (sideHit(v, S) ? ' hit' : ' miss') : ''), v)); }); tb.append(tr); });
  tw.append(tb); pn.append(tw);
  pn.append(el('p', 'note logfoot', S.line != null ? sideNote(S, SL[k].toLowerCase()) : 'Last 12 games played.'));
  ov.append(pn); document.body.append(ov);
  x.focus();
  const esc = (e) => { if (e.key === 'Escape') { ov.remove(); document.removeEventListener('keydown', esc); } }; document.addEventListener('keydown', esc);
}

// ---- Simulation tab (reworked 2026-11-24, Thomas: about the game itself): predicted score and how the game played out ----
// GameSim.renderTab plays each game 20,000 times from its lines (sim.js score); stat lines come from the book's alt ladders
// (the line where a rung would be 50/50) or, without one, our projection.
const RUNGS = {}; for (const l of D.legs) if (l.alt && l.pid && l.p > 0.5 && l.p < 0.93) (RUNGS[l.pid + '|' + l.market] = RUNGS[l.pid + '|' + l.market] || []).push(l);
function bookMed(p, k) {
  const e = (p.props || {})[k]; if (!e) return null;
  const sd = Math.max(0.8, (e.hi - e.lo) / 2.56), bp = (x) => (x.pb ?? x.p);
  if (e.line != null && e.over) return e.line + sd * GameSim.ndtri(bp(e.over));
  const rs = RUNGS[p.id + '|' + k];
  if (rs && rs.length) return rs.reduce((a, l) => a + l.line + sd * GameSim.ndtri(bp(l)), 0) / rs.length;
  return e.proj;
}
function simLines(g) {
  const [aw, hm] = g.split(' @ '), L = { sp: [], tot: [], ml: null }, bp = (l) => (l.pb ?? l.p);
  for (const l of D.legs) {
    if (l.game !== g || l.alt || l.pid) continue;
    if (l.kind === 'Spread') L.sp.push(l.side === hm ? { line: l.line, p: bp(l) } : { line: -l.line, p: 1 - bp(l) });
    else if (l.kind === 'Total') L.tot.push(l.side === 'Over' ? { line: l.line, p: bp(l) } : { line: l.line, p: 1 - bp(l) });
    else if (l.kind === 'Moneyline' && l.side === hm) L.ml = bp(l);
    else if (l.kind === 'Moneyline' && l.side === aw && L.ml == null) L.ml = 1 - bp(l);
  }
  return L;
}
function simBox(g) {
  const teams = {};
  for (const ab of g.split(' @ ')) {
    teams[ab] = D.players.filter((p) => p.game === g && p.team === ab && !(p.flags || []).some((f) => /^(Out|Doubtful)/.test(f)))
      .sort((a, b) => b.mpg - a.mpg).slice(0, 6)
      .map((p) => ({ name: p.name, vals: [Math.round(p.mpg), ...['pts', 'reb', 'ast'].map((k) => { const v = bookMed(p, k); return v == null ? null : Math.max(0, Math.round(v)); })] }));
  }
  return [{ title: 'Player', cols: ['Min', 'Pts', 'Reb', 'Ast'], teams }];
}
function boardSim() {
  const B = $('board'); B.innerHTML = '';
  if (!window.GameSim || !GameSim.renderTab || !GameSim.score) { B.append(el('div', 'empty', 'The simulation did not load. Refresh the page.')); return; }
  $('foot').textContent = 'Predicted scores: scripts/score_fit.py (no odds credits).';
  const box = el('div'); B.append(box);
  GameSim.renderTab(box, {
    sport: 'nba', games: (D.games || []).map((g) => g.game), starts: STARTS, lines: simLines, box: simBox,
    foot: `Scores come from ${BK}’${/s$/.test(BK) ? '' : 's'} spread, total and moneyline (no-vig chances), played out 20,000 times with how far real NBA results land from their lines. On 3,955 past games the lines' favorite won 68%, and a team's score was off by about 9 points on average, so read the score as the middle of a range. Stat lines are minutes per game, and points, rebounds and assists where ${BK}’${/s$/.test(BK) ? '' : 's'} alt lines would be a coin flip (our projection where there are none).`,
  });
}
function render() {
  if (state.top === 'parlays') { header(); boardParlays(); return; }
  header(); strip(); bar();
  if (state.tab === 'games') boardGames();
  else if (state.tab === 'parlay') boardParlay();
  else if (state.tab === 'record') boardRecord();
  else if (state.tab === 'sim') boardSim();
  else boardProps(state.tab);
}
render();
// My record (settings.html): a saved slip is also kept there, graded from ESPN where it can be (else marked by hand there)
function trackSlip(title) {
  const ls = slip.map((i) => LEG[i]).filter(Boolean); if (!ls.length) return;
  const sm = simOf(ls);
  GG.track('nba', ls, { title: 'NBA · ' + title, price: toAm(ls.reduce((a, l) => a * dec(l.price), 1)), p: sm ? sm.p : ls.reduce((a, l) => a * l.p, 1), book: BK,
    name: (l) => l.label, start: (l) => STARTS[l.game],
    x: (l) => { if (!l.pid) return GG.x.line ? GG.x.line(l, null, null) : null;
      return l.line == null ? null : [String(l.gid), 'stat', l.market, l.side, Number(l.line), String(l.pid), null]; } });
}
