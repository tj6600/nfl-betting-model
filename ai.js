// AI read (airead.py, Thomas 2026-12-02): shared bits for the NFL, NHL and NBA pages. SHADOW MODE: the AI's chance is shown beside the
// normal one and graded, but nothing on the page uses it until it beats the plain model.
(function () {
  const mk = (tag, cls, txt) => { const e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; };
  const pc = (p) => `${Math.round(p * 100)}%`;
  const TAG = 'AI read (testing, not used in chances yet)';
  // a note for a player's detail: what the AI changed and why
  function note(txt, gameNote) {
    if (!txt && !gameNote) return null;
    const n = mk('p', 'note ai-note');
    n.style.marginTop = '8px';
    if (txt) n.append(mk('b', null, 'AI read: '), document.createTextNode(txt)); else n.append(mk('b', null, 'AI read '));
    if (gameNote) { if (txt) n.append(mk('br')); n.append(mk('b', null, 'Game: '), document.createTextNode(gameNote)); }
    n.title = TAG;
    return n;
  }
  // a small tag beside the chance on a row: "AI 58%"
  function tag(p, base, baseName) {
    if (p == null) return null;
    const t = mk('span', 'e ai-tag', `AI ${pc(p)}`);
    t.title = `${TAG}. The ${baseName || 'plain chance'} is ${base != null ? pc(base) : 'shown beside it'}.`;
    t.style.opacity = '0.8';
    return t;
  }
  function line(label, val) { const r = mk('div'); r.append(mk('span', null, label), mk('span', null, val)); return r; }
  // the shadow record for the Model record tab
  function card(rec, on) {
    const c = mk('section', 'col');
    const h = mk('div', 'colhead'); h.append(mk('h2', null, 'AI read (testing)'), mk('span', null, 'shadow record'));
    c.append(h);
    const body = mk('div'); body.style.padding = '4px 16px 14px'; c.append(body);
    const a = (rec && rec.all) || { n: 0 };
    const vs = rec && rec.base === 'pm' ? 'model alone' : 'plain';
    const intro = mk('p', 'note', 'Before each props run, Claude reads the free injury notes, team news and depth charts with each player\'s last 3 games and suggests small role changes (NFL carries/targets, NHL shots, ice time or saves, NBA minutes). '
      + 'Its chance is shown beside the normal one but is not used for picks, parlays or this record until it beats the plain model here.'
      + (rec && rec.base === 'pm' ? ' NBA chances come from the books, so here the AI is compared with the props model alone.' : ''));
    body.append(intro);
    if (!a.n) { body.append(mk('p', 'note', on ? 'Nothing graded yet: the props it changed have not been played.' : 'Not running yet (no AI key set up), or nothing graded yet.')); return c; }
    const bk = mk('div', 'books');
    bk.append(line('Props the AI changed (graded)', `${a.n}`));
    bk.append(line('Accuracy score, lower is better', `${vs} ${a.brier_plain.toFixed(3)} · AI ${a.brier_ai.toFixed(3)}`));
    if (a.plain_n) bk.append(line('Sides each favored (50%+) that hit', `${vs} ${a.plain_won}/${a.plain_n} (${pc(a.plain_won / a.plain_n)}) · AI ${a.ai_won}/${a.ai_n || 0}${a.ai_n ? ` (${pc(a.ai_won / a.ai_n)})` : ''}`));
    if (a.flips) bk.append(line('Lean flipped by the AI', `AI right ${a.flips_ai_right} of ${a.flips}`));
    if (a.raised) bk.append(line('Sides the AI raised that hit', `${a.raised_won}/${a.raised} (${pc(a.raised_won / a.raised)})`));
    bk.append(line('Expected vs actual hit rate', `${vs} ${pc(a.exp_plain)} · AI ${pc(a.exp_ai)} · actual ${pc(a.actual)}`));
    body.append(bk);
    const better = a.brier_ai < a.brier_plain;
    body.append(mk('p', 'note', `${better ? 'So far the AI chance is closer to the results' : `So far the ${vs} chance is closer to the results`}. `
      + (a.n < 150 ? `${a.n} graded props is still a small sample; the plan is to switch it on only after 2-3 weeks if it keeps winning.` : 'Ask to switch it on if it keeps winning.')));
    return c;
  }
  window.GGAI = { note, tag, card };
})();
