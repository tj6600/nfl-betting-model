// My settings page (Thomas, 2026-11-23). Everything is saved the moment it changes, through settings.js (window.GGS):
// on this device always, and to the user's account when they sign in with Google (the same sign-in as the Friends page).
// My record grades the slips the user saved in the builders from ESPN box scores (head.html liveCheck), so it costs no odds credits.
const APP = document.getElementById('app');
const h = (tag, attrs, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') e.className = v; else if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else if (k === 'value') e.value = v; else e.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat()) if (k != null && k !== false) e.append(k instanceof Node ? k : String(k));
  return e;
};
const G = window.GGS;
const A = { user: null, fb: null, msg: '', cls: '', recMsg: '', recCls: '', more: 0, busy: false };
const am = (a) => (a > 0 ? '+' + a : String(a));
const money = (x) => (x < 0 ? '-$' : '$') + Math.abs(x).toFixed(2);
let toastT = null;
function saved() { const t = document.querySelector('.st-saved'); if (!t) return; t.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), 1200); }
function set(p) { G.set(p); render(); saved(); }

// ---------- pieces ----------
function seg(cur, opts, on) {
  return h('div', { class: 'seg', role: 'group' }, opts.map(([v, t]) => h('button', { type: 'button', 'aria-pressed': String(cur === v), onclick: () => on(v) }, t)));
}
function select(cur, opts, on, label) {
  const s = h('select', { 'aria-label': label, onchange: (e) => on(e.target.value) }, opts.map(([v, t]) => h('option', { value: String(v ?? '') }, t)));
  s.value = String(cur ?? ''); return s;
}
const row = (title, ctl, hint) => h('div', { class: 'st-row' }, h('b', null, title), ctl, hint ? h('p', { class: 'st-hint' }, hint) : null);
function moneyIn(cur, on, label) {
  return h('label', { class: 'st-money' }, '$', h('input', { type: 'number', inputmode: 'decimal', min: '1', step: '1', value: String(cur), 'aria-label': label,
    onchange: (e) => { const v = Number(e.target.value); if (v >= 1) on(v); else e.target.value = String(cur); } }));
}
function listEditor(key, items, placeholder, label) {
  const inp = h('input', { type: 'text', placeholder, 'aria-label': label, maxlength: '40', autocomplete: 'off' });
  const add = () => { const v = inp.value.trim(); if (!v) return; if (!items.some((x) => x.toLowerCase() === v.toLowerCase())) set({ [key]: items.concat([v]) }); else inp.value = ''; };
  inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } });
  return h('div', { class: 'st-row' },
    h('div', { class: 'st-inline' }, items.length ? items.map((x) => h('span', { class: 'st-chip' }, x, h('button', { type: 'button', 'aria-label': 'Remove ' + x, onclick: () => set({ [key]: items.filter((y) => y !== x) }) }, '×'))) : h('span', { class: 'st-hint' }, 'None yet.')),
    h('div', { class: 'st-add' }, inp, h('button', { type: 'button', class: 'st-btn', onclick: add }, 'Add')));
}

// ---------- account ----------
async function boot() {
  render();
  try {
    const F = await G.firebase(); A.fb = F; if (!F) { render(); return; }
    F.getRedirectResult(F.auth).catch(() => {});
    F.onAuthStateChanged(F.auth, async (u) => {
      A.user = u;
      if (u) { G.cloudOn(true); await syncNow(); } else G.cloudOn(false);
      render();
    });
  } catch (e) { A.msg = 'Sign-in didn\'t load. Settings still save on this device.'; A.cls = 'bad'; render(); }
}
async function syncNow() {
  try { await G.sync(); A.msg = 'Saved to your account. Your settings and My record follow you to any phone or computer you sign in on.'; A.cls = 'ok'; }
  catch (e) {
    console.error('settings sync', e);
    A.msg = /permission/i.test((e && (e.code || e.message)) || '') ? 'Your account couldn\'t save settings yet: the site owner needs to publish the updated Firestore rules. Settings still save on this device.' : 'Couldn\'t reach your account just now. Settings still save on this device.';
    A.cls = 'bad';
  }
}
async function signIn() {
  const F = A.fb; if (!F) return;
  const pr = new F.GoogleAuthProvider(); pr.setCustomParameters({ prompt: 'select_account' });
  try { await F.signInWithPopup(F.auth, pr); }
  catch (e) {
    if (/popup-blocked|operation-not-supported|web-storage-unsupported/.test(e.code || '')) return F.signInWithRedirect(F.auth, pr);
    if (!/popup-closed|cancelled-popup/.test(e.code || '')) { A.msg = 'Sign-in didn\'t work: ' + (e.code || e.message); A.cls = 'bad'; render(); }
  }
}
async function signOut() { if (A.fb) { await A.fb.signOut(A.fb.auth); G.cloudOn(false); A.msg = 'Signed out. Settings stay on this device.'; A.cls = ''; render(); } }
function account() {
  const c = h('section', { class: 'st-card' }, h('h2', null, 'Account'));
  const who = A.user ? `Signed in as ${A.user.displayName || 'you'}.` : A.fb ? 'Not signed in: settings are saved on this device only.' : 'Settings are saved on this device.';
  c.append(h('div', { class: 'st-acct' }, h('p', null, who),
    A.fb ? (A.user ? h('button', { type: 'button', class: 'st-btn', onclick: signOut }, 'Sign out') : h('button', { type: 'button', class: 'st-btn main', onclick: signIn }, 'Sign in with Google')) : null));
  if (A.msg) c.append(h('p', { class: 'st-msg ' + A.cls, 'aria-live': 'polite' }, A.msg));
  else if (!A.user && A.fb) c.append(h('p', { class: 'st-hint' }, 'Sign in to keep your settings and My record on every device. It\'s the same Google sign-in as the Friends page.'));
  return c;
}

// ---------- settings ----------
function style(S) {
  const c = h('section', { class: 'st-card' }, h('h2', null, 'Betting style'));
  c.append(row('Favorite book', seg(S.book, [['Fanatics', 'Fanatics'], ['DraftKings', 'DraftKings'], ['FanDuel', 'FanDuel']], (v) => set({ book: v })),
    'Prices, suggestions and betslip links on the NFL board use this book. FanDuel shows FanDuel\'s prices (and an Open in FanDuel button) on bets Fanatics or DraftKings also offer. NHL and tennis use whichever book priced the slate; college football is DraftKings only.'));
  c.append(row('Build parlays for', seg(S.mode, [['', 'Board default'], ['likely', 'Most likely to hit'], ['value', 'Best value']], (v) => set({ mode: v })),
    'Most likely to hit puts the highest-chance legs first; Best value puts the biggest edge first. Board default keeps each board\'s own pick (tennis: most likely, the others: best value).'));
  c.append(row('Max juice per leg', select(S.maxJuice, [['', 'No limit']].concat([-150, -200, -250, -300, -350, -400, -500, -700].map((v) => [v, `${v} or longer`])), (v) => set({ maxJuice: v === '' ? null : Number(v) }), 'Max juice per leg'),
    'Suggested slips leave out any leg priced shorter than this, so no leg risks much more than it pays. You can still add one by hand. Boards keep their own limits too (NHL never goes past -200).'));
  c.append(row('Lowest leg chance', select(S.minP, [['', 'Any']].concat([0.5, 0.55, 0.6, 0.65, 0.7, 0.75].map((v) => [v, `${Math.round(v * 100)}%+ to hit`])), (v) => set({ minP: v === '' ? null : Number(v) }), 'Lowest leg chance'),
    'Suggested slips only use legs the model gives at least this chance.'));
  c.append(row('Default legs', select(S.legs, [['', 'Board\'s ★ pick']].concat(Array.from({ length: 12 }, (_, i) => [i + 1, i === 0 ? '1 · straight bet' : `${i + 1} legs`])), (v) => set({ legs: v === '' ? null : Number(v) }), 'Default legs'),
    'The Legs menu opens at this size on every board. Changing it there still works for that visit.'));
  return c;
}
function moneyCard(S) {
  const c = h('section', { class: 'st-card' }, h('h2', null, 'Bankroll'));
  c.append(row('Stake per slip', moneyIn(S.unit, (v) => set({ unit: v }), 'Stake per slip'), 'Payouts on the builders and share cards, and My record\'s profit, use this amount.'));
  c.append(row('Bank Builder start', moneyIn(S.bank, (v) => set({ bank: v }), 'Bank Builder start'), 'The amount Bank Builder starts each slip with (it was $10).'));
  return c;
}
function showCard(S) {
  const c = h('section', { class: 'st-card' }, h('h2', null, 'What to show'));
  const sp = h('div', { class: 'st-checks' }, G.PAGES.map(([k, t]) => h('label', null, h('input', { type: 'checkbox', checked: !S.hideSports.includes(k),
    onchange: (e) => set({ hideSports: e.target.checked ? S.hideSports.filter((x) => x !== k) : S.hideSports.concat([k]) }) }), t)));
  c.append(row('Sports in the menu', sp, 'Unticked sports leave the sport menu at the top (the pages still open from a link). Bank Builder only mixes in the ticked leagues.'));
  const MK = [['td', 'Anytime TDs'], ['alt', 'Alt lines'], ['under', 'Unders'], ['props', 'Player props'], ['game', 'Game lines']];
  const mk = h('div', { class: 'st-checks' }, MK.map(([k, t]) => h('label', null, h('input', { type: 'checkbox', checked: S.hideMkts.includes(k),
    onchange: (e) => set({ hideMkts: e.target.checked ? S.hideMkts.concat([k]) : S.hideMkts.filter((x) => x !== k) }) }), t)));
  c.append(row('Hide these bets', mk, 'Ticked kinds leave the suggestions and the builders\' leg lists on every board.'));
  return c;
}
function favCard(S) {
  const c = h('section', { class: 'st-card' }, h('h2', null, 'Teams and players'));
  c.append(row('Pinned', listEditor('pins', S.pins, 'Team or player, e.g. BUF or Josh Allen', 'Add a pinned team or player'),
    'Legs with a pinned team or player go first in suggested slips when they qualify. Use the team abbreviation the boards show (BUF, NJD) or a player\'s name.'));
  c.append(row('Hidden', listEditor('hides', S.hides, 'Team or player to hide', 'Add a hidden team or player'),
    'Legs with a hidden team or player never show in suggestions or the builders\' leg lists.'));
  return c;
}
function alertCode() {
  try { const c = localStorage.getItem('gg-alert-code'); if (!c) return null; const j = JSON.parse(atob(c.slice(4).replace(/-/g, '+').replace(/_/g, '/'))); return String(j.s || '').split(',').filter(Boolean); } catch (e) { return null; }
}
function alertCard(S) {
  // Alert choices live on the Alerts page now (per sport parlays / opening lines, plus Ladder; Thomas 2026-12-07): this card sums them up.
  const c = h('section', { class: 'st-card' }, h('h2', null, 'Alerts'));
  const have = alertCode();
  const NAMES = { picks: 'parlays', open: 'opening lines', props: 'props posted' };
  let list = have ? (have.some((x) => x.includes('.')) ? have : have.flatMap((x) => [x + '.picks', x + '.open']).concat(['ladder.nfl', 'ladder.nba', 'ladder.nhl'])) : [];
  // NFL props posted (2026-12-09): phones saved before it existed get it with NFL parlays (scripts/push_alert.py)
  if (list.includes('nfl.picks') && !list.includes('nfl.props') && !list.includes('nfl.noprops')) list = list.concat(['nfl.props']);
  const parts = ['nfl', 'nba', 'nhl'].map((sp) => {
    const kinds = ['picks', 'open', 'props'].filter((k) => list.includes(sp + '.' + k)).map((k) => NAMES[k]);
    if (list.includes('ladder.' + sp)) kinds.push('Ladder');
    return kinds.length ? sp.toUpperCase() + ': ' + kinds.join(', ') : '';
  }).filter(Boolean);
  c.append(h('p', null, have ? (parts.length ? 'This phone gets ' + parts.join('; ') + '.' : 'Alerts are on for this phone, with nothing ticked.') : 'Alerts aren\'t on for this phone yet.'));
  c.append(h('div', null, h('a', { class: 'st-btn', href: 'alerts.html' }, '🔔 Alerts setup')));
  return c;
}

// ---------- My record ----------
const LIVE = (lg) => 'my-' + lg;
function legRes(L) { const st = liveLoad(LIVE(L.lg)); return L.r || (st && st.res && st.res[L.k]) || null; }
function slipRes(s) {
  if (s.res) return { st: s.res, d: recDec(s.price), manual: true };
  const rs = s.legs.map(legRes);
  if (rs.includes('loss')) return { st: 'lost' };
  if (rs.includes(null)) return { st: 'open' };
  const won = s.legs.filter((_, i) => rs[i] === 'win'); if (!won.length) return { st: 'push' };
  return { st: 'won', d: won.reduce((a, L) => a * recDec(L.price), 1) };
}
const profit = (s, r) => (r.st === 'won' ? (s.stake || 10) * (r.d - 1) : r.st === 'lost' ? -(s.stake || 10) : 0);
async function refresh() {
  if (A.busy) return; A.busy = true; A.recMsg = 'Checking ESPN…'; A.recCls = ''; render();
  const xs = G.slips().filter((s) => !s.res), by = {};
  for (const s of xs) for (const L of s.legs) if (L.x && ['nfl', 'nba', 'nhl', 'cfb'].includes(L.lg) && L.d) (by[L.lg] = by[L.lg] || new Map()).set(L.k, [L.k, L.d, L.x]);
  const out = [];
  for (const [lg, m] of Object.entries(by)) {
    try { await liveCheck(lg, { legs: [...m.values()] }, (t, c) => { if (c === 'bad') out.push(t); }, LIVE(lg)); } catch (e) { out.push('Could not reach ESPN for ' + lg.toUpperCase() + '.'); }
  }
  const open = G.slips().filter((s) => slipRes(s).st === 'open').length;
  A.recMsg = out.length ? out.join(' ') : !Object.keys(by).length ? 'Nothing here can be graded from ESPN yet. Mark slips by hand below.' : open ? `Updated. ${open} slip${open === 1 ? '' : 's'} still open.` : 'Updated: every slip is graded.';
  A.recCls = out.length ? 'bad' : 'ok'; A.busy = false; render();
}
function markSlip(id, res) {
  const xs = G.slips(); const s = xs.find((x) => x.id === id); if (!s) return;
  s.res = res; s.edited = Date.now(); G.saveSlips(xs); render();
}
function recordCard(S) {
  const c = h('section', { class: 'st-card', id: 'record' }, h('h2', null, 'My record'));
  c.append(h('label', { class: 'st-tog' }, h('input', { type: 'checkbox', checked: S.track, onchange: (e) => set({ track: e.target.checked }) }), 'Add the slips I save in the builders to My record'));
  const xs = G.slips().slice().reverse();
  if (!xs.length) { c.append(h('p', { class: 'st-hint' }, 'No slips yet. Tap "Save this slip" in any parlay builder (or "Save to My record" in Bank Builder) and it shows up here, graded once its games finish.')); return c; }
  const rs = xs.map(slipRes), done = xs.map((s, i) => [s, rs[i]]).filter(([, r]) => r.st === 'won' || r.st === 'lost');
  const w = done.filter(([, r]) => r.st === 'won').length, l = done.length - w;
  const pl = xs.reduce((a, s, i) => a + profit(s, rs[i]), 0), staked = done.reduce((a, [s]) => a + (s.stake || 10), 0);
  const exp = done.length ? done.reduce((a, [s]) => a + (s.p || 0), 0) / done.length : null;
  c.append(h('div', { class: 'st-tiles' },
    h('div', { class: 'st-tile' }, h('span', { class: 'k' }, 'Slips'), h('span', { class: 'v' }, `${w}–${l}`), h('span', { class: 's' }, `${rs.filter((r) => r.st === 'open').length} open`)),
    h('div', { class: 'st-tile' }, h('span', { class: 'k' }, 'Hit rate'), h('span', { class: 'v' }, done.length ? Math.round(100 * w / done.length) + '%' : '—'), h('span', { class: 's' }, exp != null ? `model said ${Math.round(exp * 100)}%` : 'after the first result')),
    h('div', { class: 'st-tile' }, h('span', { class: 'k' }, 'Profit'), h('span', { class: 'v ' + (pl >= 0 ? 'pos' : 'neg') }, (pl >= 0 ? '+' : '') + money(pl)), h('span', { class: 's' }, staked ? `${pl >= 0 ? '+' : ''}${Math.round(100 * pl / staked)}% on ${money(staked)} staked` : 'at each slip\'s stake'))));
  c.append(h('div', { class: 'st-inline' }, h('button', { type: 'button', class: 'st-btn main', disabled: A.busy, onclick: refresh }, '↻ Refresh results'),
    A.recMsg ? h('p', { class: 'st-msg ' + A.recCls, 'aria-live': 'polite' }, A.recMsg) : h('span', { class: 'st-hint' }, 'NFL, NBA, NHL and college slips grade from ESPN box scores. Tennis slips, and any leg ESPN can\'t read, you mark yourself.')));
  const lim = 20 + A.more;
  xs.slice(0, lim).forEach((s, i) => {
    const r = rs[i];
    const legs = h('ul', null, s.legs.map((L) => { const x = s.res ? null : legRes(L);
      return h('li', null, h('span', { class: x === 'win' ? 'mk-win' : x === 'loss' ? 'mk-loss' : 'mk-wait', 'aria-label': x || 'waiting' }, x === 'win' ? '✓' : x === 'loss' ? '✗' : x ? '–' : '·'),
        h('span', null, L.label, h('small', null, [L.game, L.d].filter(Boolean).join(' · '))), h('span', { class: 'num' }, am(L.price))); }));
    const lab = { won: `Won ${money(profit(s, r))}`, lost: `Lost ${money(s.stake || 10)}`, push: 'Push', open: 'Open' }[r.st];
    const mb = (res, t) => h('button', { type: 'button', class: 'st-btn sm', 'aria-pressed': String(s.res === res), onclick: () => markSlip(s.id, s.res === res ? null : res) }, t);
    c.append(h('div', { class: 'st-slip' },
      h('div', { class: 'hd' }, h('b', null, s.title || 'Slip'), h('span', { class: 'res ' + r.st }, lab + (r.manual ? ' (marked)' : ''))),
      h('span', { class: 'st-hint' }, `${new Date(s.at).toLocaleDateString([], { month: 'short', day: 'numeric' })} · ${am(s.price)}${s.book ? ' at ' + s.book : ''} · ${money(s.stake || 10)} stake · model ${Math.round((s.p || 0) * 100)}%`),
      legs,
      h('div', { class: 'acts' }, mb('won', 'Mark won'), mb('lost', 'Mark lost'), mb('push', 'Mark push'),
        h('button', { type: 'button', class: 'st-btn sm', onclick: () => { G.removeSlip(s.id); render(); } }, 'Delete'))));
  });
  if (xs.length > lim) c.append(h('button', { type: 'button', class: 'st-btn', onclick: () => { A.more += 40; render(); } }, `Show ${Math.min(40, xs.length - lim)} more`));
  return c;
}
function resetCard() {
  return h('section', { class: 'st-card' }, h('h2', null, 'Start over'),
    h('p', { class: 'st-hint' }, 'Puts every setting back to how the boards work out of the box. My record is kept.'),
    h('div', null, h('button', { type: 'button', class: 'st-btn', onclick: () => { G.reset(); render(); saved(); } }, 'Reset settings')));
}

function render() {
  if (!G) { APP.replaceChildren(h('p', { class: 'st-hint' }, 'Settings didn\'t load. Reload the page.')); return; }
  const S = G.get();
  const y = window.scrollY;
  APP.replaceChildren(account(), style(S), moneyCard(S), showCard(S), favCard(S), alertCard(S), recordCard(S), resetCard(), h('div', { class: 'st-saved', 'aria-live': 'polite' }, 'Saved'));
  window.scrollTo(0, y);
}
boot();
