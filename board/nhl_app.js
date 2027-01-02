const D = JSON.parse(document.getElementById('nhl-data').textContent);
// games that have started: the books pull pregame lines at the start, so their legs leave suggestions and the betslip link
const STARTS = {}; (D.games || []).forEach((g) => { if (g.start) STARTS[g.game] = g.start; });
const started = (game) => !!STARTS[game] && Date.parse(STARTS[game]) <= Date.now();
// "Line changed?" (board/site/lines.js, Thomas 2026-11-19): the user enters DraftKings' new line or price and the leg is
// re-priced here: shots and saves from the props model's negative binomial around the player's projection, totals from the
// game model's total-goals chances. Moneylines, puck lines (always 1.5) and alt rungs: price only.
const P_BY = Object.fromEntries(D.players.map((p) => [p.id, p])), G_BY = Object.fromEntries(D.goalies.map((p) => [p.id, p])), GM_BY = Object.fromEntries(D.games.map((g) => [g.id, g]));
function nbSize(k, pr) {   // the model's NB size; older pages without D.nb: fit it to the board's own numbers
  if (D.nb && D.nb[k]) return D.nb[k];
  if (k === 'saves' && pr.hi > pr.proj) { const sd = (pr.hi - pr.proj) / 1.28, v = sd * sd - pr.proj; return v > 0 ? pr.proj * pr.proj / v : 50; }
  if (pr.ch && pr.ch['3+'] != null) { let best = 8, err = 9; for (let r = 0.5; r < 400; r *= 1.05) { const e = Math.abs(LineEdit.dist.nb(pr.proj, r, 2.5) - pr.ch['3+']); if (e < err) { err = e; best = r; } } return best; }
  return 8;
}
function nhlModel(L, line) {
  if (L.alt) return null;
  if (L.kind === 'Total') { const g = GM_BY[L.gid]; if (!g) return null; const o = g.tpmf ? LineEdit.dist.pmf(g.tpmf, line) : LineEdit.dist.poisson(g.total, line); return L.side === 'Under' ? 1 - o : o; }
  const k = L.kind === 'Shots on goal' ? 'sog' : L.kind === 'Saves' ? 'saves' : null, pl = k && (k === 'sog' ? P_BY : G_BY)[L.pid];
  if (!pl || !pl[k]) return null;
  const o = LineEdit.dist.nb(pl[k].proj, nbSize(k, pl[k]), line); return L.side === 'Under' ? 1 - o : o;
}
// ---- live odds (board/site/live.js, worker/odds-refresh.js; Thomas 2026-11-28, as on the NFL board) ----
// A game refreshed with "↻ Refresh odds" gets its legs re-priced from the Worker's answer before anything else here reads them:
// every book's price and betslip id where that book still offers the same number; for a shots, saves or total line a book
// moved, the leg follows the new number at the board's book, with the model's chance moved along the player's or game's
// spread (as "Line changed?" does); a bet no book offers any more leaves the board. The market's chance is re-taken from the
// book's two sides when both are listed (alt rungs: price over an estimated 6% margin), then blended as scripts/nhl_board.py does.
const LIVE_STAMP = [D.day, D.propsTaken].join('|');
const LIVE_BK = { fanatics: 'Fanatics', draftkings: 'DraftKings', fanduel: 'FanDuel' };
const LIVE_FALL = [...new Set([D.book || 'Fanatics', 'Fanatics', 'DraftKings', 'FanDuel'])];
const TEAM_NM = D.teamNames || {};
const nmKey = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z]/g, '').replace(/(jr|sr|ii|iii|iv)$/, '');
const LIVE_PNAME = Object.fromEntries([...D.players, ...D.goalies].map((p) => [p.id, p.name]));
const LIVE_MK = { sog: 'player_shots_on_goal', saves: 'player_total_saves' };
const fxOf = (link) => { try { const u = new URL(link), j = JSON.parse(u.searchParams.get('deep_link_sub1') || 'null'); const x = j && j.legs && j.legs[0]; return x ? [x.eventId, x.marketId, x.selectionId].join(':') : null; } catch (e) { return null; } };
const fdOf = (link) => { try { const u = new URL(link), m = u.searchParams.get('marketId'), s = u.searchParams.get('selectionId'); return m && s ? `${m}:${s}` : null; } catch (e) { return null; } };
// what a leg is in The Odds API's terms: { mk, who (normalized player name or ''), name, pt (null = no number), main (its number can move), other }
function liveSpec(L) {
  if (L.market === 'moneyline') { const n = TEAM_NM[L.side]; return n ? { mk: 'h2h', who: '', name: n, pt: null, other: (o) => o.name !== n } : null; }
  if (L.market === 'puckline') { const n = TEAM_NM[L.side]; return n ? { mk: 'spreads', who: '', name: n, pt: L.line, other: (o, p) => o.name !== n && o.point === -p } : null; }
  if (L.market === 'total') return { mk: 'totals', who: '', name: L.side, pt: L.line, main: true, other: (o, p) => o.name !== L.side && o.point === p };
  const mk = LIVE_MK[L.market], who = nmKey(LIVE_PNAME[L.pid]); if (!mk || !who) return null;
  if (L.alt) return { mk: mk + '_alternate', who, name: 'Over', pt: L.line, alt: true, other: () => false };
  return { mk, who, name: L.side, pt: L.line, main: true, other: (o, p) => o.name !== L.side && o.point === p };
}
const imp1 = (a) => 1 / (a > 0 ? 1 + a / 100 : 1 + 100 / -a);
const LIVE_ALT_MARGIN = 1.06;   // scripts/nhl_board.py ALT_MARGIN
const swapNum = (s, a, b) => (typeof s === 'string' ? s.replace(new RegExp('(^|[^\\d.])' + String(a).replace('.', '\\.') + '(?![\\d])'), (m, p) => p + String(b)) : s);
const LIVE = {};   // game -> { at, cached, stopped, moved, gone, repriced }
function applyLive(game, ev) {
  const books = {};   // book -> market key -> outcomes
  for (const b of ev.bookmakers || []) { const B = LIVE_BK[b.key]; if (!B) continue; books[B] = {}; for (const m of b.markets || []) books[B][m.key] = m.outcomes || []; }
  const S = (LIVE[game] = { at: ev.live && ev.live.at, cached: ev.live && ev.live.cached, stopped: ev.live && ev.live.stopped, moved: 0, gone: 0, repriced: 0, books: Object.keys(books) });
  if (!S.books.length) return;
  const specKey = (sp, pt) => [sp.mk, sp.who, sp.name, pt].join('|');
  const HAVE = new Set(D.legs.filter((l) => l.game === game).map((l) => { const sp = liveSpec(l); return sp ? specKey(sp, sp.pt) : ''; }));
  const drop = (i) => {   // off the page everywhere: the leg list, its game card and the player's table
    const l = D.legs[i]; D.legs.splice(i, 1); for (const g of D.games) g.legs = g.legs.filter((x) => x !== l.id);
    for (const [k, src] of [['sog', D.players], ['saves', D.goalies]]) for (const p of src) { const pr = p[k]; if (pr) for (const sd of ['over', 'under']) if (pr[sd] && pr[sd].id === l.id) delete pr[sd]; }
  };
  for (let i = D.legs.length - 1; i >= 0; i--) {
    const l = D.legs[i]; if (l.game !== game) continue;
    const sp = liveSpec(l); if (!sp) continue;
    const mine = (o) => o.name === sp.name && (!sp.who || nmKey(o.description) === sp.who);
    const look = {};   // book -> { o, outs } exact match, or { moved: point, o, outs }
    for (const B of S.books) {
      const outs = books[B][sp.mk]; if (!outs) continue;   // the book has no such market for this game now
      const ex = outs.find((o) => mine(o) && (sp.pt == null || o.point === sp.pt));
      if (ex) { look[B] = { o: ex, outs }; continue; }
      if (sp.main) { const mv = outs.find(mine); if (mv && mv.point != null) look[B] = { o: mv, outs, moved: mv.point }; }
    }
    // a book missing from the answer keeps the board's price for it; a book in the answer prices the leg only at its number now
    const before = JSON.stringify(l.offers || {});
    l.offers = l.offers || {}; l.ids = l.ids || {};
    const exact = S.books.filter((B) => look[B] && look[B].moved == null);
    let line = sp.pt, use = exact;
    if (!exact.length) {   // no book has the board's number: follow the board's book's new one (shots, saves, totals)
      const mb = [l.book].concat(LIVE_FALL).find((B) => look[B] && look[B].moved != null);
      if (mb) { line = look[mb].moved; use = S.books.filter((B) => look[B] && look[B].o.point === line); }
    }
    const keep = line === sp.pt;
    if (!keep) for (const B of Object.keys(l.offers)) if (!S.books.includes(B)) { delete l.offers[B]; delete l.ids[B]; }   // old number's prices
    for (const B of S.books) {
      if (!use.includes(B)) { delete l.offers[B]; delete l.ids[B]; continue; }
      const o = look[B].o; l.offers[B] = Math.round(o.price);
      const id = B === 'DraftKings' ? o.sid : B === 'Fanatics' ? fxOf(o.link) : fdOf(o.link);
      if (id) l.ids[B] = id; else if (!keep) delete l.ids[B];
    }
    if (!Object.keys(l.offers).length) { drop(i); S.gone++; continue; }   // off the board everywhere
    if (!keep && HAVE.has(specKey(sp, line))) { drop(i); continue; }      // the board already has a leg at the new number
    if (!keep) {
      const v = LineEdit.anchored(nhlModel(l, line), nhlModel(l, sp.pt), l.pm);
      if (v == null) { drop(i); S.gone++; continue; }
      l.pm = Math.round(v * 1e4) / 1e4; l.label = swapNum(l.label, sp.pt, line); l.line = line;
      l.live = { line0: sp.pt, line }; S.moved++; HAVE.add(specKey(sp, line));
    }
    const b = LIVE_FALL.find((x) => l.offers[x] != null), px = l.offers[b];
    const lk = look[b], oth = lk && !sp.alt ? lk.outs.find((o) => (!sp.who || nmKey(o.description) === sp.who) && sp.other(o, line)) : null;
    let pb = l.pb;
    if (oth && px != null) pb = imp1(px) / (imp1(px) + imp1(oth.price));
    else if (sp.alt && px != null) pb = Math.min(0.995, imp1(px) / LIVE_ALT_MARGIN);
    else if (pb != null && l.price != null && px !== l.price) { let m = imp1(l.price) / pb; if (!(m >= 1 && m < 1.3)) m = 1.045; pb = Math.min(0.995, Math.max(0.005, imp1(px) / m)); }
    const w = D.weights && D.weights[l.kind] != null ? D.weights[l.kind] : 0.5;
    if (pb != null) { l.pb = Math.round(pb * 1e4) / 1e4; l.p = Math.round(dogP(l, w * l.pm + (1 - w) * pb) * 1e4) / 1e4; } else l.p = Math.round(dogP(l, l.pm) * 1e4) / 1e4;
    dogFlag(l);
    const d = 1 / imp1(px); l.book = b; l.price = px; l.edge = Math.round((l.p - 1 / d) * 1000) / 10; l.ev = Math.round((l.p * d - 1) * 1000) / 10;
    l.fx = b === 'Fanatics' ? l.ids[b] || null : null; l.sid = b === 'DraftKings' ? l.ids[b] || null : null; l.fd = b === 'FanDuel' ? l.ids[b] || null : null;
    if (JSON.stringify(l.offers) !== before) S.repriced++;
  }
  liveAdd(game, books, S, HAVE, specKey);
}
// New legs from a refresh (Thomas, 2026-12-02): every skater and goalie on this board carries the model's projection even
// before any props are posted, so a shots or saves line (or alt rung) the refresh finds that the board doesn't have yet becomes
// a leg here, priced and blended exactly as scripts/nhl_board.py would: the board's book first (else Fanatics, DraftKings,
// FanDuel), main lines need both sides at one number, alt rungs are kept at 50-97% to hit. No extra credits.
// Big-underdog shooters (scripts/nhl_board.py dog_adjust, 2026-12-09): a skater whose team is under 42% to win has his shots
// chance moved 0.15 on the log-odds scale against the Over, and his shots Overs carry a flag (out of every suggestion).
const DOG_Q = 0.42, DOG_SHIFT = 0.15, DOG_FLAG = 'Big underdog';
function dogQ(l) {
  if (l.market !== 'sog' || !l.team) return null;
  const m = D.legs.find((x) => x.id === `${l.gid}-ml-${l.team}`);
  return m && m.p != null ? m.p : null;
}
// Main-line shots Unders (Thomas, 2027-01-01): chance lowered 5 pts after the big-underdog shift (scripts/nhl_board.py UNDER_CUT).
const UNDER_CUT = 0.05;
function dogP(l, p) {
  const q = dogQ(l);
  if (q != null && q < DOG_Q && p > 0 && p < 1) p = 1 / (1 + Math.exp(-(Math.log(p / (1 - p)) + ((l.side || 'Over') === 'Over' ? -DOG_SHIFT : DOG_SHIFT))));
  if (l.market === 'sog' && l.side === 'Under' && !l.alt) p = Math.max(0.01, p - UNDER_CUT);
  return p;
}
function dogFlag(l) {
  if (!l.flags || l.market !== 'sog') return;
  l.flags = l.flags.filter((f) => !f.startsWith(DOG_FLAG));
  const q = dogQ(l);
  if (q != null && q < DOG_Q && (l.side || 'Over') === 'Over') l.flags.push(`${DOG_FLAG} (${l.team} ${Math.round(q * 100)}% to win): shots Overs hit less`);
}
const LIVE_ALT_KIND = { sog: 'Alt shots', saves: 'Alt saves' }, LIVE_KIND = { sog: 'Shots on goal', saves: 'Saves' };
function isValueLeg(L) {   // scripts/nhl_board.py is_value
  if (L.flags.length || L.alt || L.price < -200 || L.kind === 'Saves') return false;
  return L.kind === 'Shots on goal' ? L.ev >= 3 && L.p >= 0.5 : L.edge >= 3 && L.p >= 0.55;
}
function liveAdd(game, books, S, HAVE, specKey) {
  const G = D.games.find((g) => g.game === game); if (!G) return;
  const w = (k) => (D.weights && D.weights[k] != null ? D.weights[k] : 0.5);
  const idOf = (B, o) => (B === 'DraftKings' ? o.sid : B === 'Fanatics' ? fxOf(o.link) : fdOf(o.link)) || null;
  const mkLeg = (x) => {
    const d = 1 / imp1(x.price), p = dogP({ market: x.market, side: x.side, gid: G.id, team: x.pl.team }, x.pb == null ? x.pm : w(x.kind) * x.pm + (1 - w(x.kind)) * x.pb);
    const L = Object.assign({ game, gid: G.id, flags: (x.pl.flags || []).slice(), pid: x.pl.id, team: x.pl.team, side: 'Over', pick: false, cat: '', live: { added: true } }, x, {
      p: Math.round(p * 1e4) / 1e4, pm: Math.round(x.pm * 1e4) / 1e4, pb: x.pb == null ? null : Math.round(x.pb * 1e4) / 1e4,
      edge: Math.round((p - 1 / d) * 1000) / 10, ev: Math.round((p * d - 1) * 1000) / 10 });
    delete L.pl; dogFlag(L);
    L.fx = L.book === 'Fanatics' ? L.ids[L.book] || null : null; L.sid = L.book === 'DraftKings' ? L.ids[L.book] || null : null; L.fd = L.book === 'FanDuel' ? L.ids[L.book] || null : null;
    if (isValueLeg(L)) L.cat = 'Value';
    return L;
  };
  let added = 0;
  const push = (L) => { if (D.legs.some((x) => x.id === L.id)) return false; D.legs.push(L); G.legs.push(L.id); added++; return true; };
  for (const [k, src, short] of [['sog', D.players, 'sog'], ['saves', D.goalies, 'sv']]) {
    const unit = k === 'sog' ? 'shots' : 'saves', mk = LIVE_MK[k];
    for (const pl of src) {
      const pr = pl[k]; if (pl.game !== game || !pr || pr.proj == null) continue;
      const who = nmKey(pl.name), r = nbSize(k, pr), sub = `${pl.team} vs ${pl.opp} · proj ${Number(pr.proj).toFixed(1)}`;
      const mine = (o) => nmKey(o.description) === who;
      // main line: the first book (board's book first) listing both sides at one number
      if (!D.legs.some((x) => x.pid === pl.id && x.market === k && !x.alt)) {
        for (const B of LIVE_FALL) {
          const outs = ((books[B] || {})[mk] || []).filter(mine); if (!outs.length) continue;
          const cnt = {}; outs.forEach((o) => { if (o.point != null) cnt[o.point] = (cnt[o.point] || 0) + 1; });
          const ln = Number(Object.keys(cnt).sort((a, b) => cnt[b] - cnt[a])[0]);
          const ov = outs.find((o) => o.name === 'Over' && o.point === ln), un = outs.find((o) => o.name === 'Under' && o.point === ln);
          if (!ov || !un) continue;
          const po = LineEdit.dist.nb(pr.proj, r, ln), b = imp1(ov.price) / (imp1(ov.price) + imp1(un.price));
          for (const [side, o, pm, pb] of [['Over', ov, po, b], ['Under', un, 1 - po, 1 - b]]) {
            const offers = {}, ids = {};
            for (const B2 of Object.keys(books)) { const q = ((books[B2] || {})[mk] || []).find((y) => mine(y) && y.name === side && y.point === ln); if (q) { offers[B2] = Math.round(q.price); const i = idOf(B2, q); if (i) ids[B2] = i; } }
            const L = mkLeg({ id: `${pl.id}-${short}-${side}`, kind: LIVE_KIND[k], label: `${pl.name} ${side} ${ln} ${unit}`, sub, price: Math.round(o.price), pm, pb,
              market: k, side, line: ln, book: B, offers, ids, pl });
            if (push(L)) { pr.line = ln; pr[side.toLowerCase()] = { id: L.id, price: L.price, p: L.p, edge: L.edge, ev: L.ev }; HAVE.add(specKey({ mk, who, name: side }, ln)); }
          }
          break;
        }
      }
      // alt rungs ("3+ shots"): Over only, at the first book that lists each rung
      const seen = new Set(D.legs.filter((x) => x.pid === pl.id && x.market === k && x.alt).map((x) => x.line));
      for (const B of LIVE_FALL) {
        for (const o of ((books[B] || {})[mk + '_alternate'] || []).filter((y) => mine(y) && y.name === 'Over' && y.point != null)) {
          if (seen.has(o.point)) continue;
          const n = Math.floor(o.point + 0.5), offers = {}, ids = {};
          for (const B2 of Object.keys(books)) { const q = ((books[B2] || {})[mk + '_alternate'] || []).find((y) => mine(y) && y.name === 'Over' && y.point === o.point); if (q) { offers[B2] = Math.round(q.price); const i = idOf(B2, q); if (i) ids[B2] = i; } }
          const L = mkLeg({ id: `${pl.id}-${k}-alt${n}`, kind: LIVE_ALT_KIND[k], label: `${pl.name} ${n}+ ${unit}`, sub, price: Math.round(o.price),
            pm: LineEdit.dist.nb(pr.proj, r, o.point), pb: Math.min(0.995, imp1(o.price) / LIVE_ALT_MARGIN), market: k, line: o.point, alt: true, book: B, offers, ids, pl });
          seen.add(o.point);
          if (L.p >= 0.5 && L.p <= 0.97) push(L);
        }
      }
    }
  }
  if (!added) return;
  S.added = (S.added || 0) + added;
  // Best value list as scripts/nhl_board.py builds it: value legs by EV, then fair legs (edge 1.5+, 52%+) by edge
  const val = D.legs.filter((l) => l.cat === 'Value').sort((a, b) => b.ev - a.ev);
  const rest = D.legs.filter((l) => l.cat !== 'Value' && !l.flags.length && !l.alt && l.kind !== 'Saves' && l.kind !== 'Alt saves' && l.edge >= 1.5 && l.p >= 0.52 && l.price >= -200).sort((a, b) => b.edge - a.edge);
  D.pool = [...new Set([...(D.pool || []), ...val.concat(rest).map((l) => l.id)])].filter((id) => D.legs.some((l) => l.id === id));
}
if (window.GGLive && D.events) {
  const sv = GGLive.saved('nhl', LIVE_STAMP), now = Date.now();
  for (const [game, id] of Object.entries(D.events)) { const j = sv[id]; if (j && !(STARTS[game] && Date.parse(STARTS[game]) <= now)) applyLive(game, j); }
}
async function liveRefresh(games, btn, out) {
  const ids = games.map((g) => [g, (D.events || {})[g]]).filter((x) => x[1]);
  if (!ids.length) { out.textContent = 'No live odds id for this game yet: it comes with the next NHL board run.'; return; }
  btn.disabled = true; btn.textContent = '↻ Checking…'; out.textContent = '';
  const errs = [];
  for (const [g, id] of ids) { const r = await GGLive.pull('nhl', LIVE_STAMP, id); if (r.error) errs.push(`${g}: ${r.error}`); }
  if (errs.length === ids.length) { btn.disabled = false; btn.textContent = '↻ Refresh odds'; out.textContent = errs.join(' '); return; }
  try { sessionStorage.setItem('nhl-live-msg', errs.join(' ')); sessionStorage.setItem('nhl-live-back', JSON.stringify({ tab: state.tab, liveGame: state.liveGame })); sessionStorage.setItem('nhl-live-sug', '1'); } catch (e) {}
  location.reload();   // every leg, chance and suggestion is rebuilt from the new prices, as the Book switch does
}
// "Refresh odds" sits at the top of the page, in the Next pull card (board/site/nextpull.js, Thomas 2026-11-30; it used to be
// in the parlay builder). A menu picks the game; left on its default it refreshes the game picked on the board, else the
// games in the parlay slip (up to 3).
function liveTop() {
  const host = document.getElementById('np-live');
  if (!host || !window.GGLive || !GGLive.on() || !D.events) return;
  host.hidden = false; host.parentNode.hidden = false; host.parentNode.classList.add('np-has-live');
  host.replaceChildren(); host.append(el('b', null, 'Refresh odds'));
  const openG = D.games.map((g) => g.game).filter((g) => D.events[g] && !started(g));
  if (state.liveGame && !openG.includes(state.liveGame)) state.liveGame = null;
  const picked = state.game !== 'all' && openG.includes(state.game);
  const deflt = picked ? [state.game] : [...new Set(slip.map((id) => LEG[id] && LEG[id].game).filter(Boolean))].filter((g) => openG.includes(g)).slice(0, 3);
  const gs = state.liveGame ? [state.liveGame] : deflt;
  const out = el('span', 'dim np-say');
  if (openG.length) {
    const gsel = el('select'); gsel.setAttribute('aria-label', 'Game to refresh');
    gsel.append(new Option(deflt.length ? `${picked ? 'Picked game' : `Slip's game${deflt.length > 1 ? 's' : ''}`} (${deflt.join(', ')})` : 'Pick a game', ''));
    openG.forEach((g) => gsel.append(new Option(g, g)));
    gsel.value = state.liveGame || ''; gsel.onchange = () => { state.liveGame = gsel.value || null; liveTop(); };
    host.append(gsel);
  }
  let b = null;
  if (gs.length) {
    b = el('button', null, '↻ Refresh odds'); b.type = 'button'; b.onclick = () => liveRefresh(gs, b, out); host.append(b);
    const said = gs.filter((g) => LIVE[g] && LIVE[g].at).map((g) => { const S = LIVE[g]; return `${g} live ${GGLive.ago(S.at)}${S.moved ? ` (${S.moved} line${S.moved === 1 ? '' : 's'} moved)` : ''}${S.gone ? ` (${S.gone} bet${S.gone === 1 ? '' : 's'} gone)` : ''}${S.added ? ` (${S.added} new leg${S.added === 1 ? '' : 's'} added)` : ''}${S.stopped ? `. ${S.stopped}` : ''}`; });
    out.textContent = (said.length ? said.join('; ') + '. ' : '') + `Gets ${gs.join(', ')}'s current Fanatics, DraftKings and FanDuel odds (game lines, shots, saves and their alt lines) and re-prices its legs. Odds pulled by anyone in the last 10 minutes are shared, so most taps cost nothing.`;
  } else out.textContent = openG.length ? 'Pick a game to get its current odds right now (no wait for the next pull).' : 'Every game on this slate has started.';
  try { const m = sessionStorage.getItem('nhl-live-msg'); if (m) { out.textContent = m + ' ' + out.textContent; sessionStorage.removeItem('nhl-live-msg'); } } catch (e) {}
  host.append(out);
  if (gs.length) {
    const cr = el('span', 'np-cr'); host.append(cr);
    GGLive.status('nhl', D.events[gs[0]]).then((st) => {
      if (!st || !cr.isConnected) return;
      if (st.error) { cr.textContent = st.error; return; }
      if (!st.game) { b.disabled = true; cr.textContent = 'NHL live odds need the updated live-odds Worker (worker/odds-refresh.js): paste it into Cloudflare and deploy, and this button turns on.'; return; }
      const left = Math.max(0, st.cap - st.spent), pulls = Math.floor(left / 7), low = st.remaining != null && st.remaining < st.floor;
      const g = st.game, fresh = gs.length === 1 && g.free;
      const head = low ? 'Live odds are paused: the odds account is saving its credits for the scheduled pulls.'
        : !left ? `Today's ${st.cap} live-odds credits are used up. They reset at midnight ET.`
        : fresh ? `Free right now: someone got ${gs[0]}'s odds ${GGLive.ago(g.at)}, so a tap uses that copy (0 credits).`
        : `A tap now costs up to ${7 * gs.length} credits${g.at ? ` (${gs[0]} was last pulled ${GGLive.ago(g.at)})` : ''}.`;
      cr.textContent = `${head} Today: ${st.spent} of ${st.cap} live-odds credits used (shared with the NFL board), ${left} left (about ${pulls} fresh NHL game pull${pulls === 1 ? '' : 's'}).${st.remaining != null ? ` Odds account: ${Number(st.remaining).toLocaleString()} credits left this month.` : ''}`;
    });
  }
  // every open game at once, after a confirm step that shows the credit cost (Thomas, 2026-12-01)
  if (openG.length > 1 && GGLive.allControl) host.append(GGLive.allControl('nhl', openG.map((g) => [g, D.events[g]]), 7, liveRefresh));
}
window.GGLiveTop = liveTop;
// the board's book (scripts/nhl_board.py): Fanatics when it prices the slate, else DraftKings (Thomas, 2026-11-23)
// your favorite book (My settings) where it has the bet; else the board's book (board/site/settings.js rebook)
const BK = (window.GGS && GGS.rebook ? GGS.rebook(D.legs, [D.players, D.goalies, D.games]) : null) || D.book || 'DraftKings';
const LEG = Object.fromEntries(D.legs.map((l) => [l.id, l]));
function patchNhl() {
  for (const [k, src] of [['sog', D.players], ['saves', D.goalies]]) for (const p of src) {
    const pr = p[k]; if (!pr) continue; p.edited = false;
    for (const sd of ['over', 'under']) { const x = pr[sd], L = x && LEG[x.id]; if (!L) continue; Object.assign(x, { price: L.price, p: L.p, edge: L.edge, ev: L.ev }); pr.line = L.line; if (L.edited) p.edited = true; }
  }
  for (const g of D.games) { const t = g.legs.map((id) => LEG[id]).find((L) => L && L.market === 'total'); if (t) g.line_total = t.line; }
}
LineEdit.setup({ sport: 'nhl', stamp: [D.day, D.propsTaken].join('|'), legs: D.legs, model: nhlModel, name: (L) => L.label,
  bar: (r) => r.p >= 0.55 && r.edge >= 0 && r.price >= -200, barText: '55%+ to hit, fair price or better, -200 or longer',
  inSlip: (L) => slip.includes(L.id), swap: (a, b) => { slip = slip.map((i) => (i === a ? b : i)); sugIdx = -1; saveSlip(); render(); },
  weight: (L) => (D.weights[L.kind] != null ? D.weights[L.kind] : 0.5),
  sibling: (L) => D.legs.find((x) => x.id !== L.id && !x.alt && x.gid === L.gid && x.market === L.market && x.pid === L.pid) || null,
  onChange: () => { patchNhl(); render(); } });
patchNhl();
const STATS = [['sog', 'Shots on goal'], ['saves', 'Goalie saves']];
const SRC = (k) => (k === 'saves' ? D.goalies : D.players);
const SL = Object.fromEntries(STATS);
const TABS = [['games', 'Games']].concat(STATS).concat([['parlay', 'Parlay builder'], ['sim', 'Simulation'], ['record', 'Model record']]);
const state = { tab: 'games', game: 'all', liveGame: null, pos: 'all', q: '', sort: 'edge', pmin: 0.25, pq: '' };
// back where you were after a live-odds refresh reloads the page (liveRefresh)
try { const r = JSON.parse(sessionStorage.getItem('nhl-live-back') || 'null'); if (r) { state.tab = r.tab || state.tab; state.liveGame = r.liveGame || null; sessionStorage.removeItem('nhl-live-back'); } } catch (e) {}
const el = (tag, cls, txt) => { const e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; };
// team colors (Thomas, 2026-12-04; board/site/teams.js): a game's teams shown in their colors; plain text if teams.js didn't load
const tg = (g) => (window.GGT ? GGT.pill('nhl', g) : document.createTextNode(g));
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
try { slip = JSON.parse(localStorage.getItem('nhl-slip-' + D.day) || '[]').filter((id) => LEG[id]); } catch (e) { slip = []; }
const saveSlip = () => { try { localStorage.setItem('nhl-slip-' + D.day, JSON.stringify(slip)); } catch (e) {} };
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
// main-line shots and saves Overs stay out of every suggestion (Thomas, 2026-12-03; parlays.py nhl_main_over): graded boards Nov 12-Dec 1
// had them at -11% to -15% (about 1,900 legs, hit 46% where the board said 48%) while the Unders were near break-even. A shaky Over
// still swaps to the player's alt line first (safer), which stays in.
const MAIN_OVER = (l) => !l.alt && l.side === 'Over' && (l.kind === 'Shots on goal' || l.kind === 'Saves');
const noOver = (xs) => xs.filter((l) => !MAIN_OVER(l));
const VALUE_POOL = noOver(capped(dedupe((D.pool || []).map((id) => LEG[id]).filter(Boolean).map(safer))));
// NHL: the board's winner picks count as "likely" even without an edge (Thomas wants correct picks more than edge),
// but nothing priced shorter than -200, so no leg risks much more than it pays
const LIKELY_POOL = noOver(capped(dedupe(D.legs.filter((l) => (l.edge >= -3 || l.pick) && l.p >= 0.55 && l.price >= ALT_MIN_PRICE && !l.flags.length).sort((a, b) => b.p - a.p || b.edge - a.edge).map(safer))));
// High hit and 2-leg mix (Thomas, 2026-11-27; same as parlays.py suggest(extra=True)): High hit = legs 75%+ to hit, -400 or longer,
// no flags, likeliest first, up to 3 legs, never filled with weaker legs (2-leg slips like these won 12 of 18 on past NHL boards).
// 2-leg mix = the top Most likely to hit and Best value suggestions together, no leg twice.
const HIGH_P = 0.75, HIGH_MIN_PRICE = -400;
const HIGH_POOL = D.legs.filter((l) => !l.flags.length && !MAIN_OVER(l) && l.p >= HIGH_P && l.price >= HIGH_MIN_PRICE).sort((a, b) => b.p - a.p || b.edge - a.edge);
const MODE_NAME = { value: 'Best value', likely: 'Most likely to hit', high: 'High hit', mix: '2-leg mix' };
const poolOf = (m) => (m === 'value' ? VALUE_POOL : m === 'high' ? HIGH_POOL : LIKELY_POOL);
let mode = 'value';
try { const m = localStorage.getItem('nhl-mode'); mode = ['likely', 'high', 'mix'].includes(m) ? m : 'value'; } catch (e) {}
let POOL = poolOf(mode);
function withMode(m, fn) { const o = mode, op = POOL; mode = m; POOL = poolOf(m); try { return fn(); } finally { mode = o; POOL = op; } }
// market filter: pick any mix of markets (e.g. Points + Assists); none picked = every market. Suggestions follow it.
let KINDS = new Set();
const OPEN = new Set(), GLIM = {};
try { KINDS = new Set(JSON.parse(localStorage.getItem('nhl-kinds') || '[]')); } catch (e) {}
const kindOk = (L) => !KINDS.size || KINDS.has(L.kind);
const MKTS = [...new Set(D.legs.map((L) => L.kind))];
// markets DraftKings won't take in a same-game parlay: such a leg can't share its game with any other leg
const NO_SGP = new Set(['Saves', 'Alt saves']);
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
let SCOPE = null;   // a Parlays tab window's games while it is re-picked after a Refresh odds (liveSug); every market then
const usualPool = (size) => (mode === 'likely' && size >= ALT_FIRST_SIZE ? dedupe(ALT_FIRST.concat(POOL)) : POOL).filter((L) => (SCOPE ? SCOPE.has(L.game) : kindOk(L)) && !started(L.game) && GG.ok(L));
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
  const by = mode !== 'value' ? (a, b) => b.p - a.p || b.edge - a.edge : (a, b) => b.edge - a.edge || b.p - a.p;
  const ls = D.legs.filter((L) => kindOk(L) && !started(L.game) && GG.ok(L) && !MAIN_OVER(L));
  const ok = (L) => !L.flags.length && L.price >= ALT_MIN_PRICE && L.p >= 0.4;
  const alt = ls.filter((L) => L.alt && !L.flags.length && L.p >= FILL_ALT_P && L.price >= FILL_ALT_MIN).sort((a, b) => b.p - a.p || b.edge - a.edge);
  const rest = ls.filter((L) => !alt.includes(L));
  // Most likely to hit never fills with longshots (under 40% to hit, e.g. a +360 anytime TD): a shorter slip beats a junk leg (Thomas, 2026-11-24)
  const junk = (x) => mode !== 'value' && x.p < 0.4;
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
  const metric = mode !== 'value' ? (L) => L.p : (L) => L.edge / 100;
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
// Builders use the game simulation (Thomas, 2026-11-21): each next leg is chosen from the next few legs that fit (LINK_W, in
// the mode's order) by its chance given the slip's other legs from its game (goalie saves rise with the other team's shots,
// and so on). The mode's own leg stays first unless another one is at least half a point better after the links. Legs from
// different games are unaffected. Same rule as parlays.py linked_pick().
const LINK_W = 6, LINK_EPS = 0.005;
const simLink = (a, b) => (window.GameSim && GameSim.ready('nhl') && GameSim.nhl.link ? GameSim.nhl.link(a, b, D.legs || [], (l) => SIM_POS[String(l.pid)]) : 1);
function linkedPick(c, slip, metric, link) {
  if (!slip.length || c.length < 2) return c[0];
  const gain = (L) => { let r = 1; for (const x of slip) if (x.game === L.game) r *= link(L, x); return Math.min(1, L.p * r) - L.p; };   // extra chance
  let best = c[0], bg = gain(best);
  for (const L of c.slice(1)) { const g = gain(L); if (g > bg + LINK_EPS && metric(L) + g > metric(best) + bg + LINK_EPS) { best = L; bg = g; } }
  return best;
}
// growth score: Kelly bankroll growth of the slip, with each leg's chance cut 2 points for model error
// Game simulation (board/site/sim.js, Thomas 2026-11-19): same-game legs are drawn together with correlations measured on
// past NHL games (goalie saves rise with the other team's shots and with his team winning, etc.); different games multiply
const SIM_POS = Object.fromEntries((D.players || []).map((x) => [String(x.id), x.pos]));
const simOf = (ls, shade = 0) => (window.GameSim && GameSim.ready('nhl') ? GameSim.nhl.parlay(ls, D.legs || [], (l) => SIM_POS[String(l.pid)], shade) : null);
function growth(ids) {
  const sm = simOf(ids.map((id) => LEG[id]), 0.02);
  const p = sm ? sm.p : ids.reduce((a, id) => a * Math.max(0.01, LEG[id].p - 0.02), 1), b = ids.reduce((a, id) => a * dec(LEG[id].price), 1) - 1;
  const f = (b * p - (1 - p)) / b; if (f <= 0) return 0;
  return p * Math.log(1 + f * b) + (1 - p) * Math.log(1 - f);
}
// Legs picker (Thomas, 2026-11-19): any size from 1 to 12 from a menu. A size the usual rules can't fill is still built, with the
// next-best legs (relax levels in buildSlips); those legs are marked and warned about. ★ marks the best size among the usual ones.
const MAX_PICK = 12;
let SIZES = [], BEST = null, OK_SIZES = new Set(), FILL = 0, FILLS = [];
const curFill = () => FILLS[Math.max(0, sugIdx)] || 0;   // the shown suggestion's relax level
// best parlay size by growth; when no parlay has positive growth (or none can be built), suggest a straight bet
function sizesFor() {
  withMode(mode === 'mix' ? 'likely' : mode, () => {
    OK_SIZES = new Set(Array.from({ length: mode === 'high' ? MAX_LEGS : MAX_PICK }, (_, i) => i + 1).filter((k) => buildSlips(k, 1).length));
    SIZES = [...OK_SIZES].filter((k) => k <= MAX_LEGS);
    const PS = SIZES.filter((k) => k > 1 && growth(buildSlips(k, 1)[0]) > 0);
    BEST = PS.length ? PS.reduce((a, k) => (growth(buildSlips(k, 1)[0]) > growth(buildSlips(a, 1)[0]) ? k : a), PS[0]) : SIZES.includes(1) ? 1 : null;
  });
  if ((mode === 'high' || mode === 'mix') && SIZES.includes(2)) BEST = 2;   // the size the backtest backed
}
sizesFor();
const sizeName = (k) => (k === 1 ? 'Straight' : String(k));
let legCount = null;
try { legCount = +localStorage.getItem('nhl-legs') || null; } catch (e) {}
if (!(legCount >= 1 && legCount <= MAX_PICK)) legCount = BEST || 1;
let SLIPS = [];
const setMode = (m) => {
  mode = m; POOL = poolOf(m); try { localStorage.setItem('nhl-mode', m); } catch (e) {}
  sizesFor(); if (!legCount) legCount = BEST || 1;
  if (m === 'high' || m === 'mix') legCount = 2;
};
const setSize = (k) => { legCount = k; try { localStorage.setItem('nhl-legs', k); } catch (e) {} SLIPS = !k ? [] : slipsFor(k); };
// the first relax level that builds at least one slip of k legs (FILL says which); the saved suggestions as a last resort
function slipsFor(k) {
  if (mode === 'high') { const s = k <= MAX_LEGS ? buildSlips(k, 6, 0) : []; FILL = 0; FILLS = s.map(() => 0); return s; }   // never filled
  if (mode === 'mix') {   // Most likely to hit and Best value, alternating, skipping a slip that repeats a leg
    const src = ['likely', 'value'].map((m) => withMode(m, () => { const s = slipsFor(k); return { s, f: FILLS.slice() }; }));
    const seen = new Set(), out = [], fl = [];
    for (let i = 0; i < 6; i++) for (const x of src) {
      const s = x.s[i]; if (!s || s.some((id) => seen.has(id))) continue;
      s.forEach((id) => seen.add(id)); out.push(s); fl.push(x.f[i] || 0);
    }
    FILLS = fl.slice(0, 6); FILL = FILLS[0] || 0; return out.slice(0, 6);
  }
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
try { saved = JSON.parse(localStorage.getItem('nhl-saved-' + D.day) || '[]').map((s) => ({ ...s, legs: s.legs.filter((id) => LEG[id]) })).filter((s) => s.legs.length); } catch (e) { saved = []; }
const saveSaved = () => { try { localStorage.setItem('nhl-saved-' + D.day, JSON.stringify(saved)); } catch (e) {} };
const loadSug = (i) => { sugIdx = (i + SLIPS.length) % SLIPS.length; slip = SLIPS[sugIdx].slice(); saveSlip(); render(); };
const hasLines = (k) => SRC(k).some((p) => p[k] && p[k].line != null);
const hasProps = hasLines('sog') || hasLines('saves');
if (!hasProps) state.sort = 'proj';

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
try { state.top = localStorage.getItem('nhl-top') === 'research' ? 'research' : 'parlays'; } catch (e) { state.top = 'parlays'; }
if (!D.sug || !window.GGW) state.top = 'research';
function setTop(k) { state.top = k; try { localStorage.setItem('nhl-top', k); } catch (e) {} }
function header() {
  $('eyebrow').textContent = `NHL · ${D.dayLabel}`;
  $('lede').textContent = state.top === 'parlays' ? `Suggested parlays for each tip-off window tonight, built from the likeliest bets at ${BK} that are still fairly priced.` : 'Tonight\'s winners, puck lines and totals, plus shots on goal and goalie saves, set against ' + BK + '. Chances blend the model with the book; pick a game, open a player for his game log, or build a parlay.';
  const t = $('tabs'); t.innerHTML = ''; t.classList.add('top');
  if (D.sug && window.GGW) TOP.forEach(([k, label]) => { const b = el('button', 'tab', label); b.type = 'button'; b.setAttribute('role', 'tab'); b.setAttribute('aria-selected', state.top === k); b.onclick = () => { if (state.top === k) return; setTop(k); render(); window.scrollTo({ top: 0 }); }; t.append(b); });
  const sub = $('subtabs') || t; if (sub !== t) sub.innerHTML = '';
  if (state.top !== 'research') return;
  TABS.forEach(([k, label]) => { const b = el('button', 'tab', k === 'parlay' ? 'Build your own' : label); b.type = 'button'; b.setAttribute('role', 'tab'); b.setAttribute('aria-selected', state.tab === k); b.onclick = () => { state.tab = k; render(); }; sub.append(b); });
}
// Refresh odds re-picks the Parlays tab (Thomas, 2026-12-24: "Why doesn't the refresh also rebuild the parlays"). A tip-off window
// with a game whose odds were refreshed after the board was built (D.sugAt) is re-picked here with the builder's "Most likely to
// hit" rules, the ones the board run uses (daywin.py), at the new prices and with any legs the refresh added; the best combo
// too. Other windows keep the board's slips. Right after a refresh made in this browser at Fanatics, the re-picked slips go to
// the live-odds Worker and the next board or grading run saves them as a log (livecache.sug_logs) for the Model record.
const SUG_WIN = [['early', 'Early games', (h) => h < 19], ['main', '7-9 PM games', (h) => h >= 19 && h < 21], ['late', 'Late games', (h) => h >= 21], ['all', 'Whole slate', () => true]];
let SUG_LIVE;
function liveSug() {
  if (SUG_LIVE !== undefined) return SUG_LIVE;
  SUG_LIVE = null;
  if (!D.sug) return null;
  const built = D.sugAt ? Date.parse(D.sugAt) : 0, tOf = (a) => (typeof a === 'number' ? a : Date.parse(a)) || 0;
  const fresh = new Set(Object.keys(LIVE).filter((g) => LIVE[g].at && LIVE[g].books.length && tOf(LIVE[g].at) > built && !started(g)));
  if (!fresh.size) return null;
  const hourOf = (iso) => +new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', hourCycle: 'h23' }).format(new Date(iso));
  const legOut = (L) => ({ id: L.id, label: L.label, game: L.game, price: Math.round(L.price), p: Math.round(L.p * 1e4) / 1e4 });
  const pOf = (ids) => { const ls = ids.map((i) => LEG[i]), sm = simOf(ls); return Math.round((sm ? sm.p : ls.reduce((a, l) => a * l.p, 1)) * 1e4) / 1e4; };
  const out = {}, tops = [], rep = [];
  withMode('likely', () => {
    for (const [k, name, f] of SUG_WIN) {
      const gs = (D.games || []).filter((g) => g.start && !started(g.game) && f(hourOf(g.start))).map((g) => g.game);
      if (!gs.length) continue;
      const re = gs.some((g) => fresh.has(g));
      SCOPE = new Set(gs);
      try {
        // the 3-leg option 1 skips option 1's 2-leg legs; options 2-3 only avoid the new option 1 (Thomas, 2027-01-01
        // "stop reusing legs"; same as daywin.build)
        const used = new Set(), take2 = (ids, u) => ids.forEach((i) => (LEG[i] ? ties(LEG[i]) : [i]).forEach((t) => u.add(t)));
        if (re) {
          const m = { slips: {}, sp: {}, opts: {}, osp: {} };
          for (const n of [2, 3]) {
            let xs = buildSlips(n, 3, 0);
            if (n === 3 && used.size) { const a = buildSlips(n, 1, 0, new Set(used)); if (a.length) { const u1 = new Set(); take2(a[0], u1); xs = a.concat(buildSlips(n, 2, 0, u1)); } }
            if (!xs.length) continue;
            const ys = xs.map((ids) => [ids.map((i) => legOut(LEG[i])), pOf(ids)]), key = String(n);
            m.slips[key] = ys[0][0]; m.sp[key] = ys[0][1]; m.opts[key] = ys.map((y) => y[0]); m.osp[key] = ys.map((y) => y[1]);
            if (n === 2) take2(xs[0], used);
          }
          if (Object.keys(m.slips).length) out[k] = m;
          rep.push(name);
        } else if (D.sug[k]) out[k] = D.sug[k];
        const top = usualPool(1)[0];
        if (k !== 'all' && top) tops.push({ k, L: top });
      } finally { SCOPE = null; }
    }
  });
  if (!rep.length) return null;
  for (const k of Object.keys(D.sug)) if (k.startsWith('gm:') && !(k in out)) out[k] = D.sug[k];   // game parlays stay as built
  // best combo: the likeliest leg of each window (not the whole slate), the mix with the best chance that still pays even money
  let best = null;
  for (let mask = 1; mask < 1 << tops.length; mask++) {
    const pick = tops.filter((_, i) => mask & (1 << i)); if (pick.length < 2) continue;
    if (new Set(pick.map((x) => x.L.pid || x.L.id)).size < pick.length) continue;
    const d = pick.reduce((a, x) => a * dec(x.L.price), 1), p = pick.reduce((a, x) => a * x.L.p, 1), score = d >= 2 ? 10 + p : p * d;
    if (!best || score > best.score) best = { score, pick };
  }
  if (best) { const ls = best.pick.map((x) => legOut(x.L)), n = String(ls.length);
    out.combo = { slips: { [n]: ls }, sp: { [n]: Math.round(ls.reduce((a, l) => a * l.p, 1) * 1e4) / 1e4 }, wins: best.pick.map((x) => x.k) }; }
  return (SUG_LIVE = { sug: out, rep, games: [...fresh], at: Math.max(...[...fresh].map((g) => tOf(LIVE[g].at))) });
}
function boardParlays() {
  for (const id of ['games', 'bar', 'legend']) { const x = $(id); if (x) x.style.display = 'none'; }
  $('foot').textContent = '';
  const LS = liveSug();
  GGW.parlays($('board'), { sport: 'nhl', sug: LS ? LS.sug : D.sug, games: D.games || [],
    live: LS ? `Re-picked with the odds refreshed ${GGLive.ago(LS.at)}: ${LS.rep.join(', ')}, plus the best combo. Other windows are from the last board update.` : null, leg: (L) => LEG[L.id] || null, label: (L) => legLabel(L), book: BK,
    link: (ls) => (window.slipLink ? window.slipLink(BK, ls) : null), rerender: render,
    active: D.winrec ? { slips: D.winrec.slips, pending: D.live && D.live.pending, names: D.winrec.names } : null,   // Live now: started slips with progress bars
    edit: (ids) => { slip = ids.slice(); sugIdx = -1; saveSlip(); setTop('research'); state.tab = 'parlay'; render(); window.scrollTo({ top: 0 }); } });
}

function strip() {
  const s = $('games'); s.innerHTML = '';
  s.style.display = state.tab === 'record' || state.tab === 'parlay' || state.tab === 'sim' ? 'none' : '';
  const mk = (id, m, sub, g) => {
    const b = el('button', 'game'); b.setAttribute('aria-pressed', state.game === id);
    if (g && window.GGT) { b.classList.add('tg'); b.setAttribute('aria-label', `${g.away} at ${g.home}, ${sub}`); b.append(GGT.chip('nhl', g.away, g.home), el('span', 't', sub)); }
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
  $('pos').style.display = state.tab === 'saves' ? 'none' : '';
  [['all', 'All'], ['F', 'Forwards'], ['D', 'Defense']].forEach(([k, l]) => { const b = el('button', null, l); b.setAttribute('aria-pressed', state.pos === k); b.onclick = () => { state.pos = k; render(); }; pos.append(b); });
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
  [[i1, 'Likely range (10th to 90th percentile)'], [i2, 'Projection'], [i3, '' + BK + ' line']].forEach(([i, t]) => { const s = el('span'); s.append(i, t); lg.append(s); });
}

function bestSide(pr) {
  const c = [pr.over, pr.under].filter(Boolean);
  if (!c.length) return null;
  return c.reduce((a, b) => (b.edge > a.edge ? b : a));
}

function propRows(k) {
  let ps = SRC(k).filter((p) => p[k]);
  if (state.game !== 'all') ps = ps.filter((p) => p.game === state.game);
  if (state.pos !== 'all' && k !== 'saves') ps = ps.filter((p) => p.pos === state.pos);
  if (state.q) ps = ps.filter((p) => (p.name + ' ' + p.team).toLowerCase().includes(state.q));
  if (hasLines(k)) ps = ps.filter((p) => p[k].line != null);
  const key = { edge: (p) => -((bestSide(p[k]) || {}).edge ?? -99), proj: (p) => -p[k].proj, chance: (p) => -((bestSide(p[k]) || {}).p ?? (p[k].ch ? p[k].ch['3+'] : 0)), name: (p) => p.name };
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
  l.append(a, el('span', null, pr.line != null ? `line ${pr.line}` : `${Math.round(pr.lo)}–${Math.round(pr.hi)}`));
  m.append(tr, l); return m;
}

function boardProps(k) {
  const B = $('board'); B.innerHTML = '';
  const rows = propRows(k);
  $('count').textContent = `${rows.length} ${k === 'saves' ? 'goalies' : 'players'}`;
  const col = el('div', 'col');
  const h = el('div', 'colhead'); h.append(el('h2', null, SL[k]), el('span', null, hasLines(k) ? 'Lean side and ' + BK + ' price' : '' + BK + ' prop lines not pulled for this slate'));
  col.append(h);
  if (!rows.length) col.append(el('div', 'empty', 'No players match.'));
  rows.forEach((p) => {
    const pr = p[k]; const best = bestSide(pr);
    const row = el('div', 'row');
    const who = el('div', 'who'); const nb = el('button', 'namebtn', p.name); nb.onclick = () => openLog(p, k);
    const sub = k === 'saves' ? `${p.team} vs ${p.opp} · ${p.confirmed ? 'confirmed starter' : 'projected starter'} · save rate ${pr.sv.toFixed(3).slice(1)}` : `${p.team} ${p.pos} vs ${p.opp} · ${p.toi} min${p.avg != null ? ' · ' + p.avg + ' shots/game this season' : ''}`;
    who.append(nb, el('span', 's', `${sub}${p.flags.length ? ' · ' + p.flags.join('; ') : ''}`));
    const price = el('div', 'price');
    if (best) {
      const side = best === pr.over ? 'Over' : 'Under';
      const sd = el('span', 'side ' + side.toLowerCase(), `${side} ${pr.line}`);
      price.append(sd, el('span', 'o', fmt(best.price)), el('span', 'e ' + (best.edge > 0 ? 'pos' : 'neg'), `${pct(best.p)} · edge ${sgn(best.edge)}`));
      if (best.ai != null && window.GGAI) { const t = GGAI.tag(best.ai, best.p); if (t) price.append(t); }   // AI read, shadow mode
      const L = LEG[best.id];
      if (L && L.cat === 'Value') price.append(el('span', 'pill value', 'Value'));
      if (L) { price.append(LineEdit.btn(L)); if (p.edited) price.append(el('span', 'le-tag', '✎ your line')); }
    } else {
      price.append(el('span', 'o dim', pr.proj.toFixed(1)), el('span', 'e dim', pr.ch ? `3+ shots ${pct(pr.ch['3+'])}` : `proj saves`));
    }
    const mt = meter(pr);
    if (window.GGP && p.log && p.log.length) {   // last 8 games against the shown line (Thomas, 2026-12-04)
      const sl = best ? { line: pr.line, side: best === pr.over ? 'Over' : 'Under' } : { line: k === 'sog' ? 2.5 : Math.round(pr.proj) - 0.5, side: 'Over' };   // no main line: the 3+ shots chance shown, or his projection
      const f = k === 'saves' ? 'sv' : k;
      const sp = sl && GGP.strip(p.log.slice().reverse().map((x) => x[f] ?? null), sl.line, sl.side, { allLbl: `Last ${p.log.length}` });
      if (sp) mt.append(sp);
    }
    row.append(who, mt, price); col.append(row);
  });
  B.append(col);
  $('foot').textContent = hasLines(k) ? `Props from ${BK}, pulled ${D.propsTaken || ''}. Chance = half model, half ${BK} no-vig. Edge = chance minus the price's break-even, in points. Value = edge 3+ and chance 55%+ with no flag. In testing, shots-on-goal edges came almost all from Unders.` :
    BK + ' prop lines have not been pulled for this slate, so this shows projections and the model\'s chances only. Pulling shots on goal and saves costs about 2 Odds API credits per game.';
}

function boardGames() {
  const B = $('board'); B.innerHTML = '';
  const wrap = el('div', 'gcards');
  let gs = D.games; if (state.game !== 'all') gs = gs.filter((g) => g.game === state.game);
  if (!gs.length) wrap.append(el('div', 'empty', 'No games on this slate.'));
  gs.forEach((g) => {
    const c = el('div', 'col gcard');
    if (window.GGT) c.append(GGT.mu('nhl', g.away, g.home, { mid: GGT.when(g.tip) }));
    else { const h = el('div', 'colhead'); h.append(el('h2', null, g.game), el('span', null, g.tip)); c.append(h); }
    const pj = el('div', 'proj');
    const gk = (n, okk) => n ? `${n}${okk ? '' : ' (projected)'}` : 'unknown';
    [[g.pick ? `${g.pick} ${pct(g.pick_p)}` : '—', 'Pick to win'], [`${g.xg_away.toFixed(1)} – ${g.xg_home.toFixed(1)}`, 'Model goals, away – home'], [g.total.toFixed(1), 'Model total'],
     [g.line_total ?? '—', 'DK total']].forEach(([v, k]) => { const d = el('div'); d.append(el('b', null, v), el('span', null, k)); pj.append(d); });
    c.append(pj);
    c.append(el('div', 'outs', `Goalies: ${g.away} ${gk(g.gk_away, g.gk_away_ok)}; ${g.home} ${gk(g.gk_home, g.gk_home_ok)}.`));
    if (g.legs.length) {
      const tw = el('div', 'tablewrap'); const t = el('table', 'res');
      const hr = el('tr'); ['Bet', 'DK', 'Chance', 'Edge', ''].forEach((x, i) => hr.append(el('th', i ? 'num' : null, x))); t.append(hr);
      g.legs.map((id) => LEG[id]).filter(Boolean).forEach((L) => {
        const tr = el('tr'); if (L.cat === 'Value') tr.className = 'hl';
        const lab = el('td', null, `${L.kind}: ${L.label}`); { const tg = LineEdit.tag(L); if (tg) lab.append(tg); }
        tr.append(lab, el('td', 'num', fmt(L.price)), el('td', 'num', pct(L.p)), el('td', 'num ' + (L.edge > 0 ? 'pos' : 'neg'), sgn(L.edge)));
        const td = el('td', 'num lecell'); td.append(addBtn(L.id), LineEdit.btn(L)); tr.append(td); t.append(tr);
      });
      tw.append(t); c.append(tw);
    } else c.append(el('div', 'outs', '' + BK + ' lines not posted yet.'));
    const outs = [...g.out_away.map((o) => `${g.away}: ${o}`), ...g.out_home.map((o) => `${g.home}: ${o}`)];
    if (outs.length) c.append(el('div', 'outs', `Out (ESPN injury report): ${outs.join(', ')}.`));
    wrap.append(c);
  });
  B.append(wrap);
  const w = D.weights;
  $('foot').textContent = `Pick to win = the side with the higher blended chance (moneyline ${w.Moneyline * 100}% model, ${100 - w.Moneyline * 100}% ${BK} no-vig). Puck lines and totals lean on ${BK} (${w['Puck line'] * 100}% model) because the model did not beat them in testing. Goalies are ESPN's probable starters; "projected" means not yet listed, so it uses the team's most-used goalie lately. Box scores through ${D.through}.`;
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
  const h = el('div', 'colhead'); h.append(el('h2', null, 'Legs'), el('span', null, mode !== 'value' ? 'Ranked by chance to hit, ' + BK + ' prices' : 'Ranked by edge, ' + BK + ' prices')); list.append(h);
  const ctl = el('div', 'plctl');
  const q = el('input'); q.type = 'search'; q.placeholder = 'Search legs'; q.value = state.pq; q.oninput = (e) => { state.pq = e.target.value.toLowerCase(); drawList(); };
  const kl = el('span', 'dim seglab', 'Markets: tap one or more');
  const kinds = el('div', 'seg'); kinds.setAttribute('aria-label', 'Markets (pick one or more)');
  [['all', 'All']].concat(MKTS.map((k) => [k, k])).forEach(([k, l]) => {
    const b = el('button', null, l); b.setAttribute('aria-pressed', k === 'all' ? !KINDS.size : KINDS.has(k));
    b.onclick = () => {
      if (k === 'all') KINDS.clear(); else if (KINDS.has(k)) KINDS.delete(k); else KINDS.add(k);
      try { localStorage.setItem('nhl-kinds', JSON.stringify([...KINDS])); } catch (e) {}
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
    ls.sort(mode !== 'value' ? (a, b) => (b.edge >= 1) - (a.edge >= 1) || b.p - a.p : (a, b) => b.edge - a.edge);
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
        const sm = el('summary'); sm.append(el('span', 'mname', k), el('span', 'dim', `${gl.length} leg${gl.length > 1 ? 's' : ''} · best ${mode !== 'value' ? pct(gl[0].p) : sgn(gl[0].edge)}`));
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
    md.append(el('b', null, 'Build for'));
    const seg = el('div', 'seg');
    Object.entries(MODE_NAME).forEach(([k, l]) => { const b = el('button', null, l); b.setAttribute('aria-pressed', mode === k); b.onclick = () => { setMode(k); setSize(legCount); if (SLIPS.length) loadSug(0); else { sugIdx = -1; render(); } }; seg.append(b); });
    md.append(seg);
    md.append(el('span', 'dim sugbest', ({ likely: 'Highest-chance legs: board winner picks plus legs 55%+ to hit at ' + BK + '\' usual juice or better, nothing shorter than -200, up to 3 legs. A shaky Over swaps to a safer alt line',
      value: 'Value first: shots on goal with expected value 3%+, game lines with edge 3+ and 55%+ chance (saves don\'t count), nothing shorter than -200',
      high: 'Only legs 75%+ to hit, priced -400 or longer, no flags, likeliest first, up to 3 legs and never filled with weaker legs. Built for hitting, not payout: in past weeks 2-leg slips like these won 12 of 18',
      mix: 'The top 2-leg suggestions of Most likely to hit and Best value together, no leg twice' }[mode]) + (KINDS.size ? `. Only ${[...KINDS].join(' + ')} legs (market filter).` : '')));
    sl.append(md);
  }
  liveTop();   // the slip's games are the Refresh odds default (top of the page)
  if (D.legs.length) {
    const lc = el('div', 'sugnav');
    lc.append(el('b', null, 'Legs'));
    const sel = el('select', 'legsel'); sel.setAttribute('aria-label', 'Number of legs');
    for (let k = mode === 'mix' ? 2 : 1; k <= (mode === 'high' ? 3 : mode === 'mix' ? 2 : MAX_PICK); k++) sel.append(new Option(sizeOpt(k), k));
    sel.value = legCount; sel.onchange = () => { setSize(+sel.value); if (SLIPS.length) loadSug(0); else { sugIdx = -1; render(); } };
    lc.append(sel);
    lc.append(el('span', 'dim sugbest', (BEST == null ? 'No leg meets the usual bar tonight' : BEST === 1 ? '★ No parlay is worth it tonight: take a straight bet' : `★ ${BEST} legs is best tonight`) + '. ⚠ = needs alt lines or next-best legs.'));
    sl.append(lc);
    const fw = fillWarn(); if (fw) sl.append(fw);
    const gn = GG.noteEl('nhl'); if (gn) sl.append(gn);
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
  if (!legs.length) sl.append(el('div', 'empty', SLIPS.length ? 'Add legs, or load a suggested parlay. Use the arrows or Shuffle to flip between suggestions, and Save to keep one.' : mode === 'high' ? 'Add legs from the list. No leg is 75%+ to hit at -400 or longer on this slate.' : mode !== 'value' ? 'Add legs from the list. No leg is 55%+ to hit at -200 or longer on this slate.' : 'Add legs from the list. No leg meets the value rule on this slate.'));
  const box = el('div', 'slipl'), FL = fillers(legs);
  legs.forEach((L) => { const d = el('div'); const n = el('span'); n.append(legLabel(L), tx('small', null, '', L.game, ` · ${pct(L.p)}${shopTxt(L)}${LIVE[L.game] && LIVE[L.game].at ? ` · live ${GGLive.ago(LIVE[L.game].at)}` : ''}${L.live ? ` · line moved from ${L.live.line0}` : ''}`)); if (FL.has(L.id)) { const m = el('small', null, L.alt ? '⚠ Alt line, added to fill the slip' : '⚠ Next-best leg, below the usual bar'); m.style.color = 'var(--gold)'; n.append(m); } { const t = LineEdit.tag(L); if (t) n.append(t); n.append(LineEdit.btn(L)); } const x = el('button', 'x', '×'); x.setAttribute('aria-label', 'Remove'); x.onclick = () => { slip = slip.filter((i) => i !== L.id); sugIdx = -1; saveSlip(); render(); }; d.append(n, el('span', 'num', fmt(L.price)), x); box.append(d); });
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
    shb.onclick = () => window.shareSlip && window.shareSlip({ title: `NHL · ${legs.length === 1 ? 'straight bet' : legs.length + '-leg parlay'}`,
      legs: legs.map((l) => ({ label: l.label, sub: l.game, odds: fmt(l.price), tag: [FL.has(l.id) ? '⚠ ' + fillTag(l) : '', LineEdit.shareTag(l)].filter(Boolean).join(' · ') })),
      odds: fmt(toAm(d)), chance: pct(p), pays: '$' + (GG.unit() * d).toFixed(2),
      warn: FL.size ? `⚠ ${fillWords(legs.filter((l) => FL.has(l.id)))} added to fill the slip` : '' });
    shr.append(shb, el('span', 'dim', 'A compact card of this slip to screenshot or send to a friend.')); sl.append(shr);
    const games = {}; legs.forEach((l) => { games[l.game] = (games[l.game] || 0) + 1; });
    const warns = [];
    Object.entries(games).filter(([, n]) => n > 1).forEach(([g, n]) => {
      const bad = legs.filter((l) => l.game === g && NO_SGP.has(l.kind));
      if (bad.length) warns.push(['bad', `${BK === 'DraftKings' ? 'DraftKings won\'t' : 'Books often won\'t'} put goalie saves in a same-game parlay: ${bad.map((l) => l.label).join(', ')} can't be combined with the other ${g} leg${n > 2 ? 's' : ''}. Keep one leg from that game.`]);
      else { const x = sgOf[g], r = x ? x.p / Math.max(1e-9, x.pInd) : 1;
        warns.push(['warn', `${n} legs from ${g}: ${x ? `the game simulation puts them at ${pct(x.p)} to all hit, ${r >= 1.05 ? 'more than' : r <= 0.95 ? 'less than' : 'about the same as'} the ${pct(x.pInd)} from multiplying them. ` : ''}${BK} prices same-game legs together, so the real payout differs from the legs multiplied.`]); }
    });
    legs.filter((l) => started(l.game)).forEach((l) => warns.push(['bad', `${l.game} has started: the books have pulled their pregame lines, so ${l.label} won't load. Swap it out.`]));
    { const fa = legs.filter((l) => FL.has(l.id) && l.alt), fb = legs.filter((l) => FL.has(l.id) && !l.alt);
      if (fa.length) warns.push(['warn', `Alt lines, added to reach ${nLegs(legCount)}: ${fa.map((l) => l.label).join(', ')}. Likelier to hit, but they pay less and aren't the board's usual picks.`]);
      if (fb.length) warns.push(['warn', `Next-best legs, added to reach ${nLegs(legCount)}: ${fb.map((l) => l.label).join(', ')}. They miss the usual bar for ${MODE_NAME[mode]}.`]); }
    legs.filter((l) => l.edge < 0).forEach((l) => warns.push(['bad', `${l.label} has negative edge.`]));
    legs.filter((l) => l.flags.length).forEach((l) => warns.push(['warn', `${l.label}: ${l.flags.join('; ')}.`]));
    const good = ev > 0 && !warns.some((w) => w[0] === 'bad');
    const v = el('div', 'verdict ' + (good ? 'good' : ev > -0.1 ? 'warn' : 'bad'));
    v.append(el('b', null, good ? 'Positive expected value' : ev > -0.1 ? 'Close to break-even' : 'Long shot'), el('span', null, `${legs.length} leg${legs.length > 1 ? "s" : ""}. ${simd ? 'Same-game legs use the game simulation; different games multiply.' : 'Legs from different games are independent, so the chance multiplies them.'}`));
    sl.append(v);
    if (warns.length) { const ul = el('ul', 'warns'); warns.forEach(([c, t]) => ul.append(el('li', c, t))); sl.append(ul); }
  }
  cols.append(list, sl); B.append(cols);
  $('foot').textContent = 'Parlay chance: legs from the same game come from a game simulation (20,000 draws with correlations measured on 1,279 past games with DraftKings lines). NHL legs are close to independent except goalie saves, which rise with the other team\'s shots on goal and with his own team winning; legs from different games multiply. Edge is the leg\'s chance minus the break-even of its DraftKings price, in percentage points. Ranking by edge rather than payout keeps long shots from crowding the top. ★ marks the leg count whose top suggestion grows a bankroll fastest (Kelly growth, with each leg\'s chance cut 2 points for model error): more legs raise the payout, but every leg compounds the chance of being wrong. Your slip is saved in this browser.';
}

function boardRecord() {
  const B = $('board'); B.innerHTML = '';
  const M = recordMenus({ sport: 'nhl', src: D.live, rerender: boardRecord,
    views: [['all', 'Everything'], ['bets', 'Bets'], ['parlays', 'Parlays'], ['chance', 'Chance check'], ['sim', 'Simulation'], ['tests', 'Backtests']] });
  B.append(M.bar);
  if (D.winrec && window.GGW && M.show('parlays')) B.append(GGW.record(D.winrec, M.period, M.label, 'nhl'));   // the Parlays tab's slips (daywin.py)
  const LV = M.rep;
  if (M.show('sim') && (M.view === 'sim' || (D.live && (D.live.sim || []).length))) B.append(renderSimRecord((D.live || {}).sim, { sport: 'nhl', period: M.period, label: M.label }));
  if (window.GGAI && !M.period && M.view === 'all') B.append(GGAI.card(D.aiRecord, D.aiOn));   // AI read shadow record
  if (LV && (LV.cal_sections || []).length && M.show('chance')) { const cw = renderCalibration(LV.cal_sections); cw.style.marginBottom = '8px'; B.append(cw); }
  const bt = D.backtest || {}; const lv = LV;
  const fmtp = (x) => x == null ? '—' : (x * 100).toFixed(1) + '%';
  const roi = (x) => x == null ? '—' : sgn(Math.round(x * 1000) / 10) + '%';
  const mk = (title, head, rows, note) => { const c = el('div', 'col'); c.style.marginTop = '16px'; const h = el('div', 'colhead'); h.append(el('h2', null, title)); c.append(h); const tw = el('div', 'tablewrap'); const t = el('table', 'res'); const hr = el('tr'); head.forEach((x, i) => hr.append(el('th', i ? 'num' : null, x))); t.append(hr); rows.forEach((r) => { const tr = el('tr'); r.forEach((x, i) => tr.append(el('td', i ? 'num' : null, String(x)))); t.append(tr); }); tw.append(t); c.append(tw); if (note) c.append(el('p', 'note logfoot', note)); B.append(c); };
  if (M.period && !(lv && lv.groups && lv.groups.length) && !(lv && lv.parlays && lv.parlays.groups.some((g) => g.bets))) B.append(el('div', 'empty', `Nothing graded for ${M.label} yet.`));
  if (lv && lv.groups && lv.groups.length && M.show('bets')) {
    mk('Live record', ['Group', 'Bets', 'W-L', 'Hit', 'Units', 'ROI'], lv.groups.map((g) => [g.group, g.bets, `${g.won}-${g.lost}`, fmtp(g.hit), sgn(g.units), roi(g.roi)]),
       `${lv.days.length} slate${lv.days.length > 1 ? 's' : ''} graded. Every priced leg is logged when the board is built and graded at the price the board showed (DraftKings, or Fanatics from Nov 23 when it priced the slate), 1 unit per leg.`);
  }
  const pz = lv && lv.parlays && lv.parlays.groups.filter((g) => g.bets);
  const PH = D.live && D.live.parlay_hist;   // the Parlays view: every past slip leg by leg (head.html renderParlayHist; Thomas, 2026-12-04)
  if (PH && M.show('parlays')) { const w = renderParlayHist(PH, { sport: 'nhl', period: M.period, label: M.label }); w.style.marginTop = '16px'; B.append(w); }
  else if (pz && pz.length && M.show('parlays')) mk('Suggested parlays', ['Parlays', 'Count', 'W-L', 'Hit', 'Expected', 'Units', 'ROI'], pz.map((g) => [g.group, g.bets, `${g.won}-${g.lost}`, fmtp(g.hit), fmtp(g.exp_hit), sgn(g.units), roi(g.roi)]),
     'Each day\'s suggested parlays are saved when the board is built, for both Best value and Most likely to hit and every leg count (up to 6 suggestions each a day; fewer on a slate without enough qualifying legs, and from Nov 15 a leg can repeat in up to 3 suggestions so the 6 fill more often), and graded as whole parlays at the board\'s prices, 1 unit each. A parlay loses if any leg loses; pushed or voided legs drop out. Expected is the chance the board gave the parlays.');
  if (!M.show('tests')) { $('foot').textContent = 'Every priced leg is graded at the price the board showed, 1 unit per leg. Grading uses free box scores, so it costs no odds credits.'; return; }
  if (bt.winners) {
    const rows = []; Object.entries(bt.winners).forEach(([se, r]) => { [['model', 'Model'], ['blend', 'Board pick (blend)'], ['draftkings', 'DraftKings favorite']].forEach(([k, l]) => rows.push([`${se.slice(0, 4)}-${se.slice(6)}`, l, r.games, fmtp(r[k].all), r[k].conf60 ? `${fmtp(r[k].conf60[1])} (${r[k].conf60[0]})` : '—'])); });
    mk('Picking winners', ['Season', 'Picker', 'Games', 'Correct', 'When 60%+ sure (games)'], rows, 'Hockey is close to a coin flip: even DraftKings\' favorite wins only about 55-62% of the time. When the board is 60%+ sure, its pick wins about two times in three.');
  }
  if (bt.sog) {
    mk('Shots on goal vs real DraftKings lines', ['Test', 'Lines', 'Log loss: model / DK / blend', 'Edge 0+: bets, hit, ROI', 'Edge 3+: bets, hit, ROI'], Object.entries(bt.sog).map(([se, r]) => [se, r.lines, `${r.ll.model.toFixed(4)} / ${r.ll.market.toFixed(4)} / ${r.ll.blend_50.toFixed(4)}`, `${r.b0.bets}, ${fmtp(r.b0.hit)}, ${roi(r.b0.roi)}`, `${r.b3.bets}, ${fmtp(r.b3.hit)}, ${roi(r.b3.roi)}`]),
       'Lower log loss is better. The blend (half model, half DraftKings) beat DraftKings in both tests, and its picks were almost all Unders. Betting every Under blindly lost money, so the model is choosing which Unders. Samples are still small.');
  }
  const gr = [];
  if (bt.saves) gr.push(['Goalie saves (2025-26)', bt.saves.lines, `${bt.saves.ll.model.toFixed(4)} / ${bt.saves.ll.market.toFixed(4)} / ${bt.saves.ll.blend_50.toFixed(4)}`, `${bt.saves.b3.bets} bets edge 3+: ${roi(bt.saves.b3.roi)}`]);
  if (bt.ml) gr.push(['Moneyline (2025-26)', bt.ml.n, `${bt.ml.ll.model.toFixed(4)} / ${bt.ml.ll.market.toFixed(4)} / ${bt.ml.ll.blend_50.toFixed(4)}`, `${bt.ml.b0.bets} bets edge 0+: ${roi(bt.ml.b0.roi)}`]);
  if (bt.pl) gr.push(['Puck line (2025-26)', bt.pl.n, `${bt.pl.ll.model.toFixed(4)} / ${bt.pl.ll.market.toFixed(4)} / ${bt.pl.ll.blend_50.toFixed(4)}`, `model picks: ${roi(bt.pl.b0.roi)}`]);
  Object.entries(bt.totals || {}).forEach(([se, r]) => gr.push([`Totals at close (${se.slice(0, 4)}-${se.slice(6)})`, r.n, `${r.ll.model.toFixed(4)} / ${r.ll.market.toFixed(4)} / ${r.ll.blend_50.toFixed(4)}`, 'DraftKings better']));
  if (gr.length) mk('Other markets', ['Market', 'Lines', 'Log loss: model / DK / blend', 'Betting result'], gr, 'Models are fit only on earlier seasons. Saves and game lines have not shown a reliable edge, so the board leans on DraftKings for them.');
  if (B.children.length <= 1) B.append(el('div', 'empty', 'No backtest yet.'));
  $('foot').textContent = 'Backtests: scripts/nhl_props_backtest.py and scripts/nhl_game_backtest.py.';
}

// a leg's label, tappable to open the player's game log when the leg is a player prop
function legLabel(L, cls) {
  const pl = L.pid ? SRC(L.market).find((x) => x.id === L.pid) : null;
  if (!pl) return el('span', cls, L.label);
  const b = el('button', (cls ? cls + ' ' : '') + 'namebtn', L.label); b.type = 'button'; b.title = 'Game log';
  b.onclick = (e) => { e.stopPropagation(); openLog(pl, L.market, L); }; return b;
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
// Player card (board/site/player.js, Thomas 2026-12-04): bars by game, his lines tonight, game log and shot map.
// The old panel below is the fallback if player.js did not load.
function nhlCard(p, k, leg) {
  const gkp = k === 'saves', g = p.log.slice().reverse(), pr = p[k];
  const mkts = (gkp ? [['saves', 'Saves', 'saves', 'sv', 2], ['sa', 'Shots against', 'shots against', 'sa', 2]]
    : [['sog', 'Shots on goal', 'shots', 'sog', 1], ['g', 'Goals', 'goals', 'g', 1], ['a', 'Assists', 'assists', 'a', 1], ['pts', 'Points', 'points', null, 1], ['blk', 'Blocks', 'blocks', 'blk', 1], ['toi', 'Ice time', 'minutes', 'toi', 1]])
    .map(([key, label, unit, f, step]) => ({ key, label, unit, step, line: key === k && pr ? pr.line : null,
      games: g.map((x) => ({ lbl: oppAbbr(x.o), key: x.d, v: f ? (x[f] ?? null) : (x.g == null ? null : x.g + x.a) })) }));
  const S = logSide(pr, leg), extra = [];
  if (pr && pr.ch) { const c = el('div', 'lchips'); c.style.padding = '0'; Object.entries(pr.ch).forEach(([n, v]) => c.append(el('span', 'pill', `${n} shots: ${pct(v)}`))); extra.push(c); }
  if (p.flags.length) extra.push(el('div', 'loghit', p.flags.join('; ')));
  if (window.GGAI && pr) {   // AI read (shadow mode): what it would change, and its chances
    const ai = [pr.over && pr.over.ai != null ? `Over ${pct(pr.over.ai)} (used ${pct(pr.over.p)})` : '', pr.under && pr.under.ai != null ? `Under ${pct(pr.under.ai)} (used ${pct(pr.under.p)})` : ''].filter(Boolean).join(', ');
    const n = GGAI.note(pr.ai ? `${pr.ai} Projection with it: ${pr.ai_proj}.${ai ? ' AI chance: ' + ai + '.' : ''} Testing only, the chance used is unchanged.` : '', (D.aiNotes || {})[p.game]);
    if (n) extra.push(n);
  }
  const cols = gkp ? [['Date'], ['Opp'], ['Shots', 'sa'], ['Saves', 'saves'], ['SV%']] : [['Date'], ['Opp'], ['TOI', 'toi'], ['SOG', 'sog'], ['G', 'g'], ['A', 'a'], ['BLK', 'blk']];
  GGP.open({
    sport: 'nhl', name: p.name, team: p.team, pos: gkp ? 'G' : p.pos,
    sub: gkp ? `Goalie · ${p.game} · ${p.confirmed ? 'confirmed' : 'projected'} starter${pr ? ` · proj ${Math.round(pr.proj)} saves` : ''}` : `${p.pos} · ${p.game} · ${p.gp} games · ${p.toi} min lately${pr ? ` · proj ${pr.proj} shots` : ''}`,
    extra, markets: mkts, cur: k, line: S.line, side: S.side || 'Over', lines: (mk) => cardLines(p.id, mk), book: BK,
    table: { cols, rows: p.log.map((x) => (gkp ? [x.d, x.o, x.sa, x.sv, x.pct != null ? x.pct.toFixed(3).slice(1) : null] : [x.d, x.o, x.toi, x.sog, x.g, x.a, x.blk])) },
    allLbl: `Last ${g.length}`, spray: gkp ? null : { id: p.id, team: p.team }, sprayLbl: 'Shot map',
    foot: `Bars: his last ${g.length} games; green = that game would have hit the chosen side.${gkp ? '' : ' Shot map from NHL play-by-play, turned so he always shoots at the net on the right.'}`,
  });
}
function openLog(p, k, leg) {
  if (window.GGP) return nhlCard(p, k, leg);
  const ov = el('div', 'overlay'); ov.onclick = (e) => { if (e.target === ov) ov.remove(); };
  const pn = el('div', 'logpanel'); pn.setAttribute('role', 'dialog'); pn.setAttribute('aria-label', p.name + ' game log');
  const gkp = k === 'saves';
  const h = el('div', 'loghead'); const t = el('div'); t.append(el('h2', null, p.name), el('div', 'dim', gkp ? `${p.team} goalie · ${p.confirmed ? 'confirmed' : 'projected'} starter` : `${p.team} ${p.pos} · ${p.gp} games this season · ${p.toi} min lately`));
  const x = el('button', 'x', '×'); x.setAttribute('aria-label', 'Close'); x.onclick = () => ov.remove(); h.append(t, x); pn.append(h);
  const pr = p[k]; const S = logSide(pr, leg); const chips = el('div', 'lchips');
  chips.append(el('span', 'pill likely', `proj ${pr.proj}${pr.line != null ? ' · line ' + pr.line : ''}`));
  if (pr.ch) Object.entries(pr.ch).forEach(([c, v]) => chips.append(el('span', 'pill', `${c} shots: ${pct(v)}`)));
  pn.append(chips);
  if (p.flags.length) pn.append(el('div', 'loghit', p.flags.join('; ')));
  if (window.GGAI) {   // AI read (shadow mode): what it would change, and its chances
    const ai = [pr.over && pr.over.ai != null ? `Over ${pct(pr.over.ai)} (used ${pct(pr.over.p)})` : '', pr.under && pr.under.ai != null ? `Under ${pct(pr.under.ai)} (used ${pct(pr.under.p)})` : ''].filter(Boolean).join(', ');
    const n = GGAI.note(pr.ai ? `${pr.ai} Projection with it: ${pr.ai_proj}.${ai ? ' AI chance: ' + ai + '.' : ''} Testing only, the chance used is unchanged.` : '', (D.aiNotes || {})[p.game]);
    if (n) pn.append(n);
  }
  const tw = el('div', 'tablewrap'); const tb = el('table', 'res log');
  const cols = gkp ? [['d', 'Date'], ['o', 'Opp'], ['sa', 'Shots'], ['sv', 'Saves'], ['pct', 'SV%']] : [['d', 'Date'], ['o', 'Opp'], ['toi', 'TOI'], ['sog', 'SOG'], ['g', 'G'], ['a', 'A'], ['blk', 'BLK']];
  const key = gkp ? 'sv' : 'sog';
  const hr = el('tr'); cols.forEach(([, c], i) => hr.append(el('th', i > 1 ? 'num' : null, c))); tb.append(hr);
  p.log.forEach((g) => { const tr = el('tr'); cols.forEach(([c], i) => { const v = c === 'pct' && g[c] != null ? g[c].toFixed(3).slice(1) : g[c]; tr.append(el('td', (i > 1 ? 'num' : '') + (c === key && S.line != null && g[c] != null ? (sideHit(g[c], S) ? ' hit' : ' miss') : ''), v ?? '—')); }); tb.append(tr); });
  tw.append(tb); pn.append(tw);
  pn.append(el('p', 'note logfoot', S.line != null ? sideNote(S, '') : `Last ${p.log.length} games.`));
  ov.append(pn); document.body.append(ov);
  x.focus();
  const esc = (e) => { if (e.key === 'Escape') { ov.remove(); document.removeEventListener('keydown', esc); } }; document.addEventListener('keydown', esc);
}

// ---- Simulation tab (reworked 2026-11-24, Thomas: about the game itself): predicted score and how the game played out ----
// GameSim.renderTab plays each game from its moneyline and total (sim.js score: Poisson goals plus late-game ties and
// empty-netters fit on past games); stat lines are our shots and saves projections.
function simLines(g) {
  const [aw, hm] = g.split(' @ '), L = { sp: [], tot: [], ml: null }, bp = (l) => (l.pb ?? l.p);
  for (const l of D.legs) {
    if (l.game !== g || l.alt) continue;
    if (l.kind === 'Total') L.tot.push(l.side === 'Over' ? { line: l.line, p: bp(l) } : { line: l.line, p: 1 - bp(l) });
    else if (l.kind === 'Moneyline' && l.side === hm) L.ml = bp(l);
    else if (l.kind === 'Moneyline' && l.side === aw && L.ml == null) L.ml = 1 - bp(l);
  }
  return L;
}
function simBox(g) {
  const sk = {}, gk = {};
  for (const ab of g.split(' @ ')) {
    sk[ab] = D.players.filter((p) => p.game === g && p.team === ab && p.sog && !(p.flags || []).some((f) => /^(Out|Doubtful)/.test(f)))
      .sort((a, b) => b.sog.proj - a.sog.proj).slice(0, 4).map((p) => ({ name: p.name, vals: [p.sog.proj.toFixed(1)] }));
    gk[ab] = D.goalies.filter((p) => p.game === g && p.team === ab && p.saves).map((p) => ({ name: p.name + (p.confirmed ? '' : ' (not confirmed)'), vals: [Math.round(p.saves.proj)] }));
  }
  return [{ title: 'Shots on goal', cols: ['Shots'], teams: sk }, { title: 'Goalie', cols: ['Saves'], teams: gk }];
}
function boardSim() {
  const B = $('board'); B.innerHTML = '';
  if (!window.GameSim || !GameSim.renderTab || !GameSim.score) { B.append(el('div', 'empty', 'The simulation did not load. Refresh the page.')); return; }
  const box = el('div'); B.append(box);
  GameSim.renderTab(box, {
    sport: 'nhl', games: (D.games || []).map((g) => g.game), starts: STARTS, lines: simLines, box: simBox,
    foot: `Scores come from ${BK}’${/s$/.test(BK) ? '' : 's'} moneyline and total (no-vig chances). Goals are drawn the way past NHL games went: one-goal games sometimes get tied late (overtime) and leads grow with empty-net goals. On 1,316 games since 2025 the lines' favorite won 57%, the simulation called overtime 25% of the time (actual 23%), and a team's goals were off by about 1.4 on average. Stat lines are our shots and saves projections. scripts/score_fit.py; no odds credits.`,
  });
}
function render() {
  if (state.top === 'parlays') { header(); boardParlays(); return; }
  if (state.tab !== 'parlay') liveTop();   // boardParlay draws it itself
  header(); strip(); bar();
  if (state.tab === 'games') boardGames();
  else if (state.tab === 'parlay') boardParlay();
  else if (state.tab === 'record') boardRecord();
  else if (state.tab === 'sim') boardSim();
  else boardProps(state.tab);
}
render();
// right after this browser's own Refresh odds: send the re-picked Parlays tab to the Worker for the record (Fanatics prices only,
// the book the board run logs; the Worker keeps it only if it really holds a fresh pull of the refreshed games)
(() => {
  let mine = null; try { mine = sessionStorage.getItem('nhl-live-sug'); sessionStorage.removeItem('nhl-live-sug'); } catch (e) {}
  const L = mine && BK === 'Fanatics' && window.GGLive && GGLive.saveSug ? liveSug() : null;
  if (L) GGLive.saveSug('nhl', { day: String(D.day), games: L.games.map((g) => (D.events || {})[g]).filter(Boolean), starts: STARTS, modes: L.sug });
})();
// My record (settings.html): a saved slip is also kept there, graded from ESPN where it can be (else marked by hand there)
function trackSlip(title) {
  const ls = slip.map((i) => LEG[i]).filter(Boolean); if (!ls.length) return;
  const sm = typeof simOf === 'function' ? simOf(ls) : null, p = sm ? sm.p : ls.reduce((a, l) => a * l.p, 1);
  GG.track('nhl', ls, { title: 'NHL · ' + title, price: toAm(ls.reduce((a, l) => a * dec(l.price), 1)), p, book: typeof BK !== 'undefined' ? BK : 'DraftKings',
    name: (l) => l.label, start: (l) => STARTS[l.game], x: (l) => (GG.x.line ? GG.x.line(l, (P_BY[l.pid] || G_BY[l.pid] || {}).name, (P_BY[l.pid] || {}).pos) : null) });
}
