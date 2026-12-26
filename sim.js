// Game simulation for same-game parlays (Thomas, 2026-11-19). Same model as nflmodel/sim.py.
// Each bet is driven by one hidden "game outcome" number: the home margin against the spread, the total against the line,
// or a player's stat against what was expected of him. Those numbers are drawn together 20,000 times per game with the
// correlations measured on past games (sim_tables.js, from scripts/sim_fit.py and scripts/nhl_sim_fit.py), so a QB's
// yards and his receivers' yards rise and fall together, a blowout goes with the winner's rushing, and so on. A leg hits
// when its number lands past the point that matches its own chance, so every leg keeps the board's chance; only how the
// legs move together changes. Legs from different games are independent.
(function () {
  const T = window.SIM_TABLES || {};
  const N = 20000;
  function ndtri(p) {   // inverse normal CDF (Acklam)
    p = Math.min(1 - 1e-12, Math.max(1e-12, p));
    const a = [-39.69683028665376, 220.9460984245205, -275.9285104469687, 138.357751867269, -30.66479806614716, 2.506628277459239];
    const b = [-54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972, -13.28068155288572];
    const c = [-0.007784894002430293, -0.3223964580411365, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
    const d = [0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416];
    const q = p < 0.5 ? p : 1 - p; let x;
    if (q < 0.02425) { const t = Math.sqrt(-2 * Math.log(q)); x = (((((c[0] * t + c[1]) * t + c[2]) * t + c[3]) * t + c[4]) * t + c[5]) / ((((d[0] * t + d[1]) * t + d[2]) * t + d[3]) * t + 1); }
    else { const u = q - 0.5, r = u * u; x = (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * u / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1); }
    return p < 0.5 ? x : -x;
  }
  // seeded normal draws (same numbers every time, so a slip's chance doesn't flicker between renders)
  const Z = {};
  function draws(k) {
    if (Z[k]) return Z[k];
    let s = 7 + k * 7919;
    const u = () => { s |= 0; s = (s + 0x6D2B79F5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    const z = new Float64Array(N * k);
    for (let i = 0; i < z.length; i += 2) { const r = Math.sqrt(-2 * Math.log(u() + 1e-300)), th = 2 * Math.PI * u(); z[i] = r * Math.cos(th); if (i + 1 < z.length) z[i + 1] = r * Math.sin(th); }
    return (Z[k] = z);
  }
  function chol(C) {   // Cholesky; null when the matrix isn't positive definite
    const k = C.length, L = C.map(() => new Array(k).fill(0));
    for (let i = 0; i < k; i++) for (let j = 0; j <= i; j++) {
      let s = C[i][j]; for (let m = 0; m < j; m++) s -= L[i][m] * L[j][m];
      if (i === j) { if (s <= 1e-6) return null; L[i][i] = Math.sqrt(s); } else L[i][j] = s / L[j][j];
    }
    return L;
  }
  // P(X > a, Y > b) for standard normals with correlation rho: exact (Gauss-Legendre, 40 nodes, as nflmodel/sim.py's
  // bvn_upper), so two-leg chances and the builders' leg links match the Python logs exactly
  const GL = (() => {   // Legendre nodes and weights on [-1, 1]
    const n = 40, x = [], w = [];
    for (let i = 1; i <= n; i++) {
      let z = Math.cos(Math.PI * (i - 0.25) / (n + 0.5)), dp = 0;
      for (let it = 0; it < 100; it++) {
        let p0 = 1, p1 = z; for (let k = 2; k <= n; k++) { const p2 = ((2 * k - 1) * z * p1 - (k - 1) * p0) / k; p0 = p1; p1 = p2; }
        dp = n * (z * p1 - p0) / (z * z - 1); const dz = p1 / dp; z -= dz; if (Math.abs(dz) < 1e-15) break;
      }
      x.push(z); w.push(2 / ((1 - z * z) * dp * dp));
    }
    return { x, w };
  })();
  function erf(x) {   // Abramowitz-Stegun 7.1.26, as sim.py
    const s = Math.sign(x); x = Math.abs(x); const t = 1 / (1 + 0.3275911 * x);
    return s * (1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x));
  }
  const Phi = (x) => 0.5 * (1 + erf(x / Math.SQRT2)), phi = (x) => Math.exp(-0.5 * x * x) / Math.sqrt(2 * Math.PI);
  function bvnUpper(a, b, rho) {
    const lo = Math.min(8, Math.max(-8, a)), hi = 8, s = Math.sqrt(Math.max(1 - rho * rho, 1e-12)); let t = 0;
    for (let i = 0; i < GL.x.length; i++) { const x = (hi - lo) / 2 * GL.x[i] + (hi + lo) / 2; t += GL.w[i] * phi(x) * (1 - Phi((b - rho * x) / s)); }
    return (hi - lo) / 2 * t;
  }
  // chance every leg hits. ps: each leg's chance; dirs: +1 = hits on a high number (Over, Yes, the home side), -1 = low;
  // C: correlations of the legs' hidden numbers before direction
  function joint(ps, dirs, C) {
    const k = ps.length; if (!k) return 1; if (k === 1) return ps[0];
    if (k === 2) { const r = Math.max(-0.999, Math.min(0.999, C[0][1] * dirs[0] * dirs[1])); return bvnUpper(ndtri(1 - ps[0]), ndtri(1 - ps[1]), r); }
    let A = C.map((r, i) => r.map((v, j) => (i === j ? 1 : v * dirs[i] * dirs[j]))), L = chol(A);
    for (let t = 0; !L && t < 40; t++) { A = A.map((r, i) => r.map((v, j) => (i === j ? 1 : v * 0.95))); L = chol(A); }   // shrink until consistent
    if (!L) return ps.reduce((a, p) => a * p, 1);
    const cut = ps.map((p) => ndtri(1 - p)), z = draws(k); let hit = 0;
    for (let n = 0; n < N; n++) {
      const o = n * k; let ok = true;
      for (let i = 0; i < k && ok; i++) { let y = 0; for (let j = 0; j <= i; j++) y += L[i][j] * z[o + j]; ok = y > cut[i]; }
      if (ok) hit++;
    }
    return hit / N;
  }
  const C1 = {};
  // legs: [{p, game, v}] with v = that sport's hidden-number description; rho(a, b) -> correlation of two v's
  function parlay(legs, rho) {
    const byGame = {}; legs.forEach((l) => (byGame[l.game] = byGame[l.game] || []).push(l));
    let p = 1, pInd = 1; const groups = [];
    for (const [game, xs] of Object.entries(byGame)) {
      const ind = xs.reduce((a, l) => a * l.p, 1); pInd *= ind;
      if (xs.length === 1) { p *= xs[0].p; continue; }
      const key = xs.map((l) => l.id + ':' + l.p).sort().join('|');
      if (!(key in C1)) {
        const C = xs.map((a, i) => xs.map((b, j) => (i === j ? 1 : rho(a.v, b.v))));
        C1[key] = joint(xs.map((l) => l.p), xs.map((l) => l.v.dir), C);
      }
      p *= C1[key]; groups.push({ game, n: xs.length, p: C1[key], pInd: ind });
    }
    return { p, pInd, groups };
  }
  // ---- NFL ----
  // a leg's hidden number: mar = home margin vs spread, tot = total vs line, or a player's pass/rush/rec/recs/td
  const NFL_POS = { pass: 'QB', rush: 'RB', rec: 'WR', recs: 'WR', td: 'WR' };
  function nflVar(l, pos, favHome) {
    const [away, home] = l.game.split(' @ ');
    if (l.kind === 'Game') {
      if (/-total$/.test(l.key)) return { stat: 'tot', dir: l.sl === 'Under' ? -1 : 1, favHome };
      const team = String(l.sl).split(' ')[0];
      return { stat: 'mar', dir: team === home ? 1 : -1, favHome };
    }
    const stat = l.kind === 'TD' ? 'td' : l.kind === 'Milestone' ? l.key.split('-').pop().toLowerCase() : l.kind.toLowerCase();
    let ps = pos || NFL_POS[stat]; if (!['QB', 'RB', 'WR', 'TE'].includes(ps)) ps = NFL_POS[stat];
    return { stat, pos: ps, pid: l.pid, team: l.team, home: l.team === home, dir: l.alt || l.sl === 'Over' || l.sl === 'Yes' ? 1 : -1 };
  }
  function nflRho(a, b) {
    const R = (T.nfl || {}).rho || {}, g = (s) => s === 'mar' || s === 'tot';
    if (g(a.stat) && !g(b.stat)) [a, b] = [b, a];
    if (g(a.stat)) { if (a.stat === b.stat) return 0.999; const m = a.stat === 'mar' ? a : b; return m.favHome == null ? 0 : (R['mar:fav|tot|g'] || 0) * (m.favHome ? 1 : -1); }
    if (b.stat === 'mar') return (R[`${a.stat}:${a.pos}|mar|tm`] || 0) * (a.home ? 1 : -1);
    if (b.stat === 'tot') return R[`${a.stat}:${a.pos}|tot|g`] || 0;
    if (a.pid === b.pid && a.stat === b.stat) return 0.999;
    const ta = `${a.stat}:${a.pos}`, tb = `${b.stat}:${b.pos}`, rel = a.pid === b.pid ? 'self' : a.team === b.team ? 'tm' : 'opp';
    return R[[ta, tb].sort().join('|') + '|' + rel] || 0;
  }
  // which side each game's favorite is, from the board's spread (or moneyline) legs
  function nflFavs(all) {
    const f = {};
    for (const l of all) if (l.kind === 'Game' && /-spread$/.test(l.key)) { const m = String(l.sl).match(/^(\S+) (-?[\d.]+)/); if (m && +m[2] < 0) f[l.game] = m[1] === l.game.split(' @ ')[1]; }
    for (const l of all) if (l.kind === 'Game' && /-moneyline$/.test(l.key) && !(l.game in f) && l.price < -100) f[l.game] = l.sl === l.game.split(' @ ')[1];
    return f;
  }
  let FAV = null;
  // ls: board legs; all: every leg on the board (for favorites); posOf(l): the player's position if known
  function nflParlay(ls, all, posOf, shade = 0) {
    FAV = FAV || nflFavs(all || ls);
    return parlay(ls.map((l) => ({ id: l.id, game: l.game, p: Math.max(0.01, l.p - shade), v: nflVar(l, posOf ? posOf(l) : l.pos, FAV[l.game]) })), nflRho);
  }
  // ---- NHL ----  mar = home goal difference vs the moneyline, tot = goals vs the total, sog (F or D skater), saves (G)
  function nhlVar(l, pos, favHome) {
    const home = l.game.split(' @ ')[1];
    if (l.kind === 'Moneyline' || l.kind === 'Puck line') return { stat: 'mar', dir: l.side === home ? 1 : -1, favHome };
    if (l.kind === 'Total') return { stat: 'tot', dir: l.side === 'Under' ? -1 : 1, favHome };
    const stat = /saves/i.test(l.kind) ? 'saves' : 'sog';
    return { stat, pos: stat === 'saves' ? 'G' : pos === 'D' ? 'D' : 'F', pid: l.pid, team: l.team, home: l.team === home, dir: l.side === 'Under' ? -1 : 1 };
  }
  function tableRho(sport) {
    return (a, b) => {
      const R = (T[sport] || {}).rho || {}, g = (s) => s === 'mar' || s === 'tot';
      if (g(a.stat) && !g(b.stat)) [a, b] = [b, a];
      if (g(a.stat)) { if (a.stat === b.stat) return 0.999; const m = a.stat === 'mar' ? a : b; return m.favHome == null ? 0 : (R['mar:fav|tot|g'] || 0) * (m.favHome ? 1 : -1); }
      if (b.stat === 'mar') return (R[`${a.stat}:${a.pos}|mar|tm`] || 0) * (a.home ? 1 : -1);
      if (b.stat === 'tot') return R[`${a.stat}:${a.pos}|tot|g`] || 0;
      if (a.pid === b.pid && a.stat === b.stat) return 0.999;
      const rel = a.pid === b.pid ? 'self' : a.team === b.team ? 'tm' : 'opp';
      return R[[`${a.stat}:${a.pos}`, `${b.stat}:${b.pos}`].sort().join('|') + '|' + rel] || 0;
    };
  }
  let NFAV = null;
  function nhlParlay(ls, all, posOf, shade = 0) {
    if (!NFAV) { NFAV = {}; for (const l of all || ls) if (l.kind === 'Moneyline' && l.p > 0.5) NFAV[l.game] = l.side === l.game.split(' @ ')[1]; }
    return parlay(ls.map((l) => ({ id: l.id, game: l.game, p: Math.max(0.01, l.p - shade), v: nhlVar(l, posOf ? posOf(l) : null, NFAV[l.game]) })), tableRho('nhl'));
  }
  // ---- NBA (Thomas, 2026-11-24) ----  mar = home margin vs the spread, tot = points vs the total, a player's pts / reb / ast /
  // fg3m / pra by position group G, F or C (scripts/nba_sim_fit.py)
  function nbaVar(l, pos, favHome) {
    const home = l.game.split(' @ ')[1];
    if (l.kind === 'Moneyline' || l.kind === 'Spread') return { stat: 'mar', dir: l.side === home ? 1 : -1, favHome };
    if (l.kind === 'Total') return { stat: 'tot', dir: l.side === 'Under' ? -1 : 1, favHome };
    const ps = ['G', 'F', 'C'].includes(pos) ? pos : 'F';
    return { stat: l.market || l.stat, pos: ps, pid: l.pid, team: l.team, home: l.team === home, dir: l.side === 'Under' ? -1 : 1 };
  }
  let BFAV = null;
  const bfav = (all) => { if (!BFAV) { BFAV = {}; for (const l of all) if (l.kind === 'Moneyline' && l.p > 0.5) BFAV[l.game] = l.side === l.game.split(' @ ')[1]; } return BFAV; };
  function nbaParlay(ls, all, posOf, shade = 0) {
    const F = bfav(all || ls);
    return parlay(ls.map((l) => ({ id: l.id, game: l.game, p: Math.max(0.01, l.p - shade), v: nbaVar(l, posOf ? posOf(l) : null, F[l.game]) })), tableRho('nba'));
  }
  // how much two same-game legs help each other: P(both) / (P(a) x P(b)); 1 for different games. The builders use it to
  // pick legs that rise together and skip legs that work against each other (Thomas, 2026-11-21)
  const LK = {};
  function linkOf(sport, a, b, va, vb, rho) {
    if (a.game !== b.game) return 1;
    const key = sport + '|' + [a.id + ':' + a.p, b.id + ':' + b.p].sort().join('|');
    if (!(key in LK)) {
      const pa = Math.max(0.01, Math.min(0.99, a.p)), pb = Math.max(0.01, Math.min(0.99, b.p));
      LK[key] = joint([pa, pb], [va.dir, vb.dir], [[1, rho(va, vb)], [rho(va, vb), 1]]) / (pa * pb);
    }
    return LK[key];
  }
  function nflLink(a, b, all, posOf) {
    if (a.game !== b.game) return 1; FAV = FAV || nflFavs(all || [a, b]);
    const v = (l) => nflVar(l, posOf ? posOf(l) : l.pos, FAV[l.game]);
    return linkOf('nfl', a, b, v(a), v(b), nflRho);
  }
  function nhlLink(a, b, all, posOf) {
    if (a.game !== b.game) return 1;
    if (!NFAV) { NFAV = {}; for (const l of all || [a, b]) if (l.kind === 'Moneyline' && l.p > 0.5) NFAV[l.game] = l.side === l.game.split(' @ ')[1]; }
    const v = (l) => nhlVar(l, posOf ? posOf(l) : null, NFAV[l.game]);
    return linkOf('nhl', a, b, v(a), v(b), tableRho('nhl'));
  }
  function nbaLink(a, b, all, posOf) {
    if (a.game !== b.game) return 1;
    const F = bfav(all || [a, b]), v = (l) => nbaVar(l, posOf ? posOf(l) : null, F[l.game]);
    return linkOf('nba', a, b, v(a), v(b), tableRho('nba'));
  }
  // ---- Predicted score (Thomas, 2026-11-24): each game's final score simulated 20,000 times from its betting lines ----
  // The lines (spread, total, moneyline no-vig chances) set where the score is centred; how spread out real results are around
  // them was measured on past games by scripts/score_fit.py (odds_log/backtest/score_backtest.md). No odds credits.
  //   NFL / NBA  home margin and total drawn as normals (sdM, sdT, slightly linked by rho); NFL team scores then land on real
  //              football scores (17, 20, 24...) by how often each happened since 2018; a tie goes to overtime
  //   NHL        regulation goals Poisson; a one-goal game is tied late (overtime) or gets an empty-netter, a two-goal lead
  //              gets an empty-netter, at the rates past games showed
  const SCORE = {"nfl":{"sdM":12.7,"sdT":13.17,"rho":0.024,"freq":[0.0099,0.0005,0.0007,0.0187,0.0005,0.0009,0.0174,0.0177,0.0024,0.0185,0.0457,0.0043,0.0124,0.0367,0.0271,0.0118,0.039,0.0624,0.0114,0.0279,0.0702,0.0342,0.0239,0.0457,0.0618,0.0151,0.0306,0.0597,0.029,0.0168,0.0373,0.0451,0.0105,0.0179,0.035,0.0147,0.0091,0.0172,0.0202,0.003,0.0097,0.0122,0.0091,0.0036,0.0051,0.0064,0.0013,0.0028,0.0047,0.0013,0.0007,0.0024,0.0015,0.0007,0.0011,0.0009,0.0011,0.0005,0.0005,0.0009,0.0005],"lgT":45},"nba":{"sdM":13.52,"sdT":18.17,"rho":0.023,"lgT":226},"nhl":{"tie":0.28,"en1":0.12,"en2":0.4}};
  const Pz = (x) => Phi(x);
  function centre(S, L) {
    // L: { sp: [{line: home handicap, p: home covers}], tot: [{line, p: over}], ml: home win chance }
    const m = L.sp.length ? L.sp.reduce((a, x) => a + (-x.line + S.sdM * ndtri(Math.min(0.97, Math.max(0.03, x.p)))), 0) / L.sp.length
      : L.ml != null ? S.sdM * ndtri(Math.min(0.97, Math.max(0.03, L.ml))) : 0;
    const t = L.tot.length ? L.tot.reduce((a, x) => a + x.line + S.sdT * ndtri(Math.min(0.97, Math.max(0.03, x.p))), 0) / L.tot.length : S.lgT;
    return { m, t };
  }
  const SNAP = {};
  function nflSnap(x, u) {   // a team's simulated points -> a real football score, near x, weighted by how often it happens
    const k = Math.round(Math.max(-4, Math.min(64, x)) * 4);
    let c = SNAP[k];
    if (!c) {
      const xx = k / 4, f = SCORE.nfl.freq; let s = 0; c = [];
      for (let i = 0; i < f.length; i++) { s += f[i] * Math.exp(-((i - xx) ** 2) / (2 * 2.4 * 2.4)); c.push(s); }
      c = SNAP[k] = c.map((v) => v / s);
    }
    let i = 0; while (i < c.length - 1 && c[i] < u) i++;
    return i;
  }
  function nflPick(x) {   // the likeliest real football score near x
    const f = SCORE.nfl.freq; let best = 0, bv = -1;
    for (let i = 0; i < f.length; i++) { const v = f[i] * Math.exp(-((i - x) ** 2) / (2 * 1.6 * 1.6)); if (v > bv) { bv = v; best = i; } }
    return best;
  }
  function normalFinals(sport, L) {
    const S = SCORE[sport], { m, t } = centre(S, L), z = draws(4), F = new Map(); let ot = 0;
    const r = S.rho * (m >= 0 ? 1 : -1), q = Math.sqrt(1 - r * r);
    for (let n = 0; n < N; n++) {
      const o = n * 4, zm = z[o], zt = r * zm + q * z[o + 1];
      const M = m + S.sdM * zm, Tt = t + S.sdT * zt;
      let h = (Tt + M) / 2, a = (Tt - M) / 2;
      if (sport === 'nfl') { h = nflSnap(h, Pz(z[o + 2])); a = nflSnap(a, Pz(z[o + 3])); }
      else { h = Math.round(h); a = Math.round(a); }
      if (h === a) {   // overtime
        ot++;
        const homeWins = z[o + 2] + z[o + 3] > -m / S.sdM * 1.4;
        if (sport === 'nfl') { if (homeWins) h += z[o + 3] > 0.5 ? 6 : 3; else a += z[o + 3] > 0.5 ? 6 : 3; }
        else { const ex = 9 + Math.round(Math.abs(z[o + 3]) * 3); h += Math.round(ex / 2); a += ex - Math.round(ex / 2); if (homeWins) h += 2 + Math.round(Math.abs(z[o + 2]) * 2); else a += 2 + Math.round(Math.abs(z[o + 2]) * 2); }
      }
      const k = h * 1000 + a; F.set(k, (F.get(k) || 0) + 1 / N);
    }
    let ph = m, pa = 0;
    const eh = (t + m) / 2, ea = (t - m) / 2;
    if (sport === 'nfl') { ph = nflPick(eh); pa = nflPick(ea); } else { ph = Math.round(eh); pa = Math.round(ea); }
    return { F, ot: ot / N, eh, ea, pick: [ph, pa] };
  }
  function nhlFinals(lh, la) {
    const S = SCORE.nhl, K = 14, pm = (l) => { const o = []; let v = Math.exp(-l); for (let k = 0; k < K; k++) { o.push(v); v *= l / (k + 1); } return o; };
    const X = pm(lh), Y = pm(la), F = new Map(), w = lh / (lh + la); let ot = 0;
    const add = (h, a, p) => { const k = h * 1000 + a; F.set(k, (F.get(k) || 0) + p); };
    for (let i = 0; i < K; i++) for (let j = 0; j < K; j++) {
      const p = X[i] * Y[j], d = i - j; if (p < 1e-9) continue;
      if (Math.abs(d) === 1) {
        const ti = d > 0 ? i : i + 1, tj = d > 0 ? j + 1 : j, pt = p * S.tie; ot += pt;
        add(ti + 1, tj, pt * w); add(ti, tj + 1, pt * (1 - w));
        if (d > 0) add(i + 1, j, p * (1 - S.tie) * S.en1); else add(i, j + 1, p * (1 - S.tie) * S.en1);
        add(i, j, p * (1 - S.tie) * (1 - S.en1));
      } else if (Math.abs(d) === 2) { if (d > 0) add(i + 1, j, p * S.en2); else add(i, j + 1, p * S.en2); add(i, j, p * (1 - S.en2)); }
      else if (d === 0) { ot += p; add(i + 1, j, p * w); add(i, j + 1, p * (1 - w)); }
      else add(i, j, p);
    }
    return { F, ot };
  }
  const fsum = (F, f) => { let s = 0; for (const [k, p] of F) if (f(Math.floor(k / 1000), k % 1000)) s += p; return s; };
  function nhlScore(L) {
    const ph = L.ml != null ? L.ml : 0.5, tl = L.tot.length ? L.tot[0] : null;
    let lo = 2.5, hi = 9.5, s = 0.5, R = null;
    for (let it = 0; it < (tl ? 16 : 1); it++) {
      const Tt = tl ? (lo + hi) / 2 : 6.1; let s0 = 0.25, s1 = 0.75;
      for (let jt = 0; jt < 16; jt++) { s = (s0 + s1) / 2; R = nhlFinals(Tt * s, Tt * (1 - s)); if (fsum(R.F, (h, a) => h > a) < ph) s0 = s; else s1 = s; }
      if (tl) { if (fsum(R.F, (h, a) => h + a > tl.line) < tl.p) lo = Tt; else hi = Tt; }
    }
    const eh = fsum(R.F, () => true) && [...R.F].reduce((x, [k, p]) => x + Math.floor(k / 1000) * p, 0), ea = [...R.F].reduce((x, [k, p]) => x + (k % 1000) * p, 0);
    const favHome = fsum(R.F, (h, a) => h > a) >= 0.5; let best = null;
    for (const [k, p] of R.F) { const h = Math.floor(k / 1000), a = k % 1000; if ((h > a) === favHome && (!best || p > best.p)) best = { h, a, p }; }
    return { F: R.F, ot: R.ot, eh, ea, pick: [best.h, best.a] };
  }
  const SC_CACHE = {};
  function score(sport, game, L) {
    const key = sport + '|' + game + '|' + JSON.stringify(L);
    if (SC_CACHE[key]) return SC_CACHE[key];
    const R = sport === 'nhl' ? nhlScore(L) : normalFinals(sport, L);
    const pHome = fsum(R.F, (h, a) => h > a), favHome = pHome >= 0.5;
    let [h, a] = R.pick;   // the predicted score always has the likelier winner ahead
    if (favHome && h <= a) h = a + (sport === 'nhl' ? 1 : sport === 'nfl' ? 3 : 1);
    if (!favHome && a <= h) a = h + (sport === 'nhl' ? 1 : sport === 'nfl' ? 3 : 1);
    const q = (f, x) => { const v = [...R.F].map(([k, p]) => [f(k), p]).sort((u, w) => u[0] - w[0]); let c = 0; for (const [s, p] of v) { c += p; if (c >= x) return s; } return v[v.length - 1][0]; };
    const H = (k) => Math.floor(k / 1000), A = (k) => k % 1000;
    const top = [...R.F].sort((u, w) => w[1] - u[1]).slice(0, 6).map(([k, p]) => ({ h: H(k), a: A(k), p }));
    const out = { F: R.F, pHome, ot: R.ot, eh: R.eh, ea: R.ea, h, a, top,
      hR: [q(H, 0.25), q(H, 0.75)], aR: [q(A, 0.25), q(A, 0.75)], tR: [q((k) => H(k) + A(k), 0.25), q((k) => H(k) + A(k), 0.75)],
      over: L.tot.length ? fsum(R.F, (x, y) => x + y > L.tot[0].line) : null, line: L.tot.length ? L.tot[0].line : null,
      by: (lo, hi, home) => fsum(R.F, (x, y) => { const d = home ? x - y : y - x; return d >= lo && d <= hi; }) };
    return (SC_CACHE[key] = out);
  }
  // ---- Simulation tab (Thomas, 2026-11-21; reworked 2026-11-24 around the game itself): predicted score, who wins and how ----
  // cfg: { sport, games: [game 'AWY @ HOM'], starts {game: iso}, lines(game) -> {sp, tot, ml} from the book's no-vig chances,
  //        box(game) -> [{title, cols, teams: {abbr: [{name, vals}]}}] projected stat lines (optional), foot (optional text) }
  const SIM_CSS = `.simgrid{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:8px;margin-bottom:16px}
.simtile{display:flex;flex-direction:column;gap:3px;text-align:left;font:inherit;color:var(--ink);background:var(--panel);border:1px solid var(--line);
border-radius:10px;padding:9px 11px;cursor:pointer;min-height:44px;position:relative}.simtile:hover{border-color:var(--muted)}
.simtile[aria-expanded=true]{border-color:var(--turf);box-shadow:0 0 0 1px var(--turf)}
.st-when{font-size:11px;color:var(--muted)}.st-row{display:flex;justify-content:space-between;gap:8px;font-variant-numeric:tabular-nums;font-size:15px}
.st-row.w b{color:var(--turf)}.st-row:not(.w){color:var(--muted)}.st-pct{font-size:12px;color:var(--muted)}
.st-open{position:absolute;top:8px;right:9px;font-size:11px;color:var(--turf)}.simtile[aria-expanded=true] .st-open{transform:rotate(180deg)}
.simpanel{grid-column:1/-1;margin:0}.simhint{margin:0 0 8px;font-size:13px;color:var(--muted)}.simclose{margin-left:auto;padding:4px 8px}
.simcard{margin-bottom:16px}.simcard .colhead h2{margin-right:10px}.simbody{padding:12px 14px 14px}.simh{font-size:13px;margin:16px 0 6px;text-transform:uppercase;letter-spacing:.04em;color:var(--muted)}
.sb{display:grid;grid-template-columns:auto 1fr auto;align-items:center;gap:6px 12px;max-width:460px}
.sb-team{font-weight:600;font-size:17px}.sb-score{font-size:30px;font-weight:700;font-variant-numeric:tabular-nums;text-align:right;line-height:1.1}
.sb-w .sb-score,.sb-w .sb-team{color:var(--turf)}.sb-l{color:var(--muted)}.sb-pct{font-size:13px;color:var(--muted);text-align:right;white-space:nowrap}
.sb-lab{grid-column:1/-1;font-size:12px;color:var(--muted);text-transform:uppercase;letter-spacing:.04em}
.winbar{display:flex;height:10px;border-radius:999px;overflow:hidden;margin:10px 0 4px;max-width:460px;background:var(--line)}
.winbar span{display:block;height:100%}.winbar .wb-h{background:var(--turf)}.winbar .wb-a{background:var(--muted);opacity:.55}
.story{margin:6px 0 0;padding-left:18px;line-height:1.5;max-width:68ch}.story li{margin:2px 0}
.outc{display:grid;grid-template-columns:minmax(90px,auto) 1fr 44px;gap:5px 10px;align-items:center;max-width:520px;font-size:14px}
.outc .ob{height:14px;border-radius:4px;background:var(--turf);min-width:2px}.outc .ob.dog{background:var(--muted);opacity:.6}.outc .ot{font-size:12px;color:var(--muted)}
.outc .op{text-align:right;font-variant-numeric:tabular-nums}.scorechips{display:flex;flex-wrap:wrap;gap:6px}
.scorechips span{border:1px solid var(--line);border-radius:999px;padding:3px 10px;font-size:13px;font-variant-numeric:tabular-nums;white-space:nowrap}
.simcard table.res td,.simcard table.res th{padding:6px 8px}.boxgrid{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:10px 16px}
.boxgrid h4{margin:4px 0;font-size:14px}.simnote{font-size:12px;color:var(--muted);margin:14px 0 0;max-width:68ch}`;
  function renderTab(box, cfg) {
    if (!document.getElementById('sim-css')) { const st = document.createElement('style'); st.id = 'sim-css'; st.textContent = SIM_CSS; document.head.append(st); }
    const el = (t, c, x) => { const e = document.createElement(t); if (c) e.className = c; if (x != null) e.textContent = x; return e; };
    const pc = (p) => (p == null ? '—' : p > 0 && p < 0.01 ? '<1%' : Math.round(p * 100) + '%');
    const sp = cfg.sport, unit = sp === 'nhl' ? 'goal' : 'point', units = (n) => `${n} ${unit}${n === 1 ? '' : 's'}`;
    const now = Date.now(), games = cfg.games.filter((g) => !(cfg.starts[g] && Date.parse(cfg.starts[g]) <= now))
      .sort((a, b) => (Date.parse(cfg.starts[a] || 0) || 0) - (Date.parse(cfg.starts[b] || 0) || 0));
    box.replaceChildren();
    if (!games.length) { box.append(el('div', 'empty', 'No upcoming games with betting lines on this board.')); return; }
    const when = (g) => { const t = cfg.starts[g]; return t ? new Date(t).toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' }) + ' ET' : ''; };
    const S = {}; for (const g of games) { const L = cfg.lines(g); if (L && (L.sp.length || L.tot.length || L.ml != null)) S[g] = score(sp, g, L); }
    box.append(el('p', 'note simhint', 'Each game played 20,000 times from its betting lines. Cards show the predicted final score and each team’s chance to win. Tap a game to see how it played out.'));
    const grid = el('div', 'simgrid'); box.append(grid);
    let open = null;
    const close = () => { if (!open) return; open.tile.setAttribute('aria-expanded', 'false'); open.panel.remove(); open = null; };
    for (const g of games) {
      const R = S[g]; if (!R) continue;
      const [aw, hm] = g.split(' @ '), hw = R.h > R.a;
      const t = el('button', 'simtile'); t.type = 'button'; t.setAttribute('aria-expanded', 'false');
      const row = (abbr, sc, p, w) => { const r = el('span', 'st-row' + (w ? ' w' : '')); r.append(el('b', null, abbr), el('span', null, String(sc))); return r; };
      t.append(el('span', 'st-when', when(g).replace(/ ET$/, '').replace(':00', '')), row(aw, R.a, 1 - R.pHome, !hw), row(hm, R.h, R.pHome, hw),
        el('span', 'st-pct', `${hw ? hm : aw} wins ${pc(hw ? R.pHome : 1 - R.pHome)}`), el('span', 'st-open', '▾'));
      t.setAttribute('aria-label', `${g}: predicted ${aw} ${R.a}, ${hm} ${R.h}. Open the simulation`);
      t.onclick = () => {
        const was = open && open.tile === t; close(); if (was) return;
        const panel = detail(g, R); panel.classList.add('simpanel');
        const x = el('button', 'lnk simclose', 'Close ▴'); x.type = 'button'; x.onclick = () => { close(); t.focus(); };
        panel.querySelector('.colhead').append(x);
        t.after(panel); t.setAttribute('aria-expanded', 'true'); open = { tile: t, panel };
        t.scrollIntoView({ block: 'start', behavior: 'smooth' });
      };
      grid.append(t);
    }
    function detail(g, R) {
      const [aw, hm] = g.split(' @ '), favHome = R.pHome >= 0.5, fav = favHome ? hm : aw, dog = favHome ? aw : hm, pf = favHome ? R.pHome : 1 - R.pHome;
      const c = el('section', 'col simcard'), h = el('div', 'colhead'); h.append(el('h2', null, g), el('span', null, when(g))); c.append(h);
      const b = el('div', 'simbody'); c.append(b);
      // scoreboard
      const sbx = el('div', 'sb'); sbx.append(el('span', 'sb-lab', 'Predicted final'));
      for (const [ab, sc, p, home] of [[aw, R.a, 1 - R.pHome, false], [hm, R.h, R.pHome, true]]) {
        const w = (home ? R.h > R.a : R.a > R.h) ? 'sb-w' : 'sb-l';
        const tm = el('span', 'sb-team ' + w, ab + (home ? ' (home)' : '')), s = el('span', 'sb-score ' + w, String(sc)), pp = el('span', 'sb-pct', `wins ${pc(p)}`);
        sbx.append(tm, s, pp);
      }
      b.append(sbx);
      const wb = el('div', 'winbar'); const sa = el('span', favHome ? 'wb-a' : 'wb-h'); sa.style.width = ((1 - R.pHome) * 100).toFixed(1) + '%'; const sh = el('span', favHome ? 'wb-h' : 'wb-a'); sh.style.width = (R.pHome * 100).toFixed(1) + '%';
      wb.title = `${aw} ${pc(1 - R.pHome)} · ${hm} ${pc(R.pHome)}`; wb.append(sa, sh); b.append(wb);
      // the story, in plain sentences
      b.append(el('h3', 'simh', 'How it played out'));
      const ul = el('ul', 'story'), li = (x) => ul.append(el('li', null, x));
      const share = (p) => { const n = Math.round(1 / p); return p >= 0.45 ? `${pc(p)}` : `${pc(p)}, about 1 in ${n}`; };
      li(`${fav} won ${Math.round(pf * N).toLocaleString()} of the 20,000 games (${pc(pf)}). ${dog} won the other ${pc(1 - pf)}.`);
      const fBy = (lo, hi) => R.by(lo, hi, favHome), dBy = (lo, hi) => R.by(lo, hi, !favHome);
      if (sp === 'nba') {
        li(`Close finishes (decided by 5 or fewer): ${share(fBy(1, 5) + dBy(1, 5))}. Blowouts (15 or more): ${share(fBy(15, 99) + dBy(15, 99))}.`);
        if (R.ot >= 0.01) li(`Went to overtime: ${share(R.ot)}.`);
      } else if (sp === 'nfl') {
        li(`One-score games (8 or fewer): ${share(fBy(1, 8) + dBy(1, 8))}. Decided by a field goal or less: ${share(fBy(1, 3) + dBy(1, 3))}. Blowouts (17 or more): ${share(fBy(17, 99) + dBy(17, 99))}.`);
        if (R.ot >= 0.01) li(`Tied after 60 minutes and went to overtime: ${share(R.ot)}.`);
      } else {
        li(`One-goal games: ${share(fBy(1, 1) + dBy(1, 1))}. Went to overtime or a shootout: ${share(R.ot)}. Won by 3 or more (empty-net goals included): ${share(fBy(3, 99) + dBy(3, 99))}.`);
      }
      const med = (home) => { let c2 = 0; const tot = R.by(1, 999, home), v = [];
        for (let d = 1; d < 80; d++) v.push([d, R.by(d, d, home)]);
        for (const [d, p] of v) { c2 += p; if (c2 >= tot / 2) return d; } return 1; };
      li(`When ${fav} won, the usual margin was ${units(med(favHome))}. When ${dog} won, it was usually by ${units(med(!favHome))}.`);
      li(`${aw} usually scored ${R.aR[0]}–${R.aR[1]} and ${hm} ${R.hR[0]}–${R.hR[1]} (the middle half of games). Combined: ${R.tR[0]}–${R.tR[1]}` +
        (R.line != null ? `, over ${R.line} in ${pc(R.over)} of games.` : '.'));
      b.append(ul);
      // outcomes chart
      const bands = sp === 'nba' ? [[11, 99, 'by 11+'], [6, 10, 'by 6–10'], [1, 5, 'by 1–5']] : sp === 'nfl' ? [[15, 99, 'by 15+'], [9, 14, 'by 9–14'], [4, 8, 'by 4–8'], [1, 3, 'by 1–3']]
        : [[3, 99, 'by 3+'], [2, 2, 'by 2'], [1, 1, 'by 1']];
      b.append(el('h3', 'simh', 'How the 20,000 games ended'));
      const oc = el('div', 'outc'), rows = [];
      for (const [lo, hi, lab] of bands) rows.push([`${fav} ${lab}`, R.by(lo, hi, favHome), false]);
      for (const [lo, hi, lab] of bands.slice().reverse()) rows.push([`${dog} ${lab}`, R.by(lo, hi, !favHome), true]);
      const mx = Math.max(...rows.map((r) => r[1]));
      for (const [lab, p, d] of rows) { const bar = el('div', 'ob' + (d ? ' dog' : '')); bar.style.width = (p / mx * 100).toFixed(1) + '%'; const wrap = el('div'); wrap.append(bar); oc.append(el('span', null, lab), wrap, el('span', 'op', pc(p))); }
      b.append(oc);
      if (sp === 'nhl') {
        b.append(el('h3', 'simh', 'Most common final scores'));
        const ch = el('div', 'scorechips');
        for (const x of R.top.slice(0, sp === 'nhl' ? 6 : 5)) { const w = x.h > x.a ? hm : aw; ch.append(el('span', null, `${w} ${Math.max(x.h, x.a)}–${Math.min(x.h, x.a)} · ${pc(x.p)}`)); }
        b.append(ch);
      }
      // projected stat lines
      const secs = cfg.box ? cfg.box(g) || [] : [];
      if (secs.some((s) => Object.values(s.teams).some((r) => r.length))) {
        b.append(el('h3', 'simh', 'Projected stat lines'));
        const bg = el('div', 'boxgrid');
        for (const ab of [aw, hm]) {
          const col = el('div'); col.append(el('h4', null, ab));
          for (const s of secs) {
            const rs = s.teams[ab] || []; if (!rs.length) continue;
            const tw = el('div', 'tablewrap'), t = el('table', 'res'), hr = el('tr');
            [s.title].concat(s.cols).forEach((x, i) => hr.append(el('th', i ? 'num' : null, x))); t.append(hr);
            for (const r of rs) { const tr = el('tr'); tr.append(el('td', null, r.name)); r.vals.forEach((v) => tr.append(el('td', 'num', v == null ? '—' : String(v)))); t.append(tr); }
            tw.append(t); col.append(tw);
          }
          bg.append(col);
        }
        b.append(bg);
      }
      b.append(el('p', 'simnote', cfg.foot || ''));
      return c;
    }
  }
  window.GameSim = { joint, parlay, ndtri, nfl: { parlay: nflParlay, rho: nflRho, v: nflVar, link: nflLink }, nhl: { parlay: nhlParlay, link: nhlLink }, nba: { parlay: nbaParlay, link: nbaLink }, ready: (s) => !!(T[s] && T[s].rho), renderTab, score, games: (s) => (T[s] || {}).games || 0 };
})();
