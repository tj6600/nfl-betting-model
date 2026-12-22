"""Build the TEST copy of the site: today's live site plus only the changes on the ui-test branch (Thomas, 2026-12-19).

  python scripts/test_site.py OUT_DIR [--live origin/epa-model] [--test origin/ui-test]

Run from a checkout of the live branch (epa-model) with full history and the ui-test branch fetched; the "Test site"
workflow (.github/workflows/test-site.yml) does that and publishes OUT_DIR to the ui-test-site branch, which a second
Render static site serves. The live site and its data are never touched: nothing here is committed to epa-model.

How the copy is made:
  1. Every file ui-test changed since it split from epa-model (code, templates, static pages) is laid over today's live
     files. Logged data (odds_log/, *_data/, output/) and the built pages are always the live ones.
  2. Built pages (index.html, nhl.html, ...) are the templates in board/ glued around a data block. When only templates
     changed, the old template text in each built page is swapped for the new one, so the page keeps today's live data.
  3. When Python changed, or a template could not be found in a built page, every board is rebuilt with its no-logging
     switch. No Odds API key is passed, so a rebuild can never spend credits.
  4. Every page gets a red TEST SITE bar and "TEST ·" in its tab title.
"""
import argparse, difflib, os, re, shutil, subprocess, sys

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
SITE = os.path.join(ROOT, 'board', 'site')
BUILT = ['index.html', 'nba.html', 'nhl.html', 'cfb.html', 'tennis.html', 'bank.html', 'bank_old.html',
         'multi.html', 'friends.html', 'settings.html']
# logs that only the test branch has so far (a new record being tried out) come from ui-test anyway
TEST_DATA = ('odds_log/parlays_win/', 'odds_log/nba/parlays_win/', 'odds_log/nhl/parlays_win/', 'odds_log/multi_tab/')
DATA = ('odds_log/', 'nba_data/', 'nhl_data/', 'cfb_data/', 'tennis_data/', 'output/', 'board/site/group/', 'board/site/spray/')
# the same no-logging rebuilds the 9 AM grading run uses; td_board.py has no switch but only rewrites pages + Bank Builder logs,
# which stay in this throwaway checkout
BUILDS = [['scripts/td_board.py'], ['scripts/nba_board.py', '--no-log'], ['scripts/nhl_board.py', '--no-log'],
          ['scripts/cfb_board.py', '--no-log'], ['scripts/tennis_board.py', '--no-log'], ['scripts/friends_board.py', '--no-grade'],
          ['scripts/bank_board.py', '--no-log']]
BAR = ('<div id="gg-test-bar" style="position:relative;background:#c62828;color:#fff;'
       'font:700 13px/1.3 system-ui,sans-serif;text-align:center;padding:6px 10px;letter-spacing:.04em">'
       'TEST SITE · changes here are not live · data copied from the live site{when}</div>\n')


def git(*a):
    return subprocess.run(['git', *a], cwd=ROOT, check=True, capture_output=True).stdout


def swap_hunks(pages, old, new):
    """Swap only the changed lines when a template is in the pages with small edits (head.html gets each page's own <title>).
    Every changed block of lines must sit in the pages word for word; returns False (rebuild) when one doesn't."""
    a, b = old.splitlines(keepends=True), new.splitlines(keepends=True)
    hunks = []
    for tag, i1, i2, j1, j2 in difflib.SequenceMatcher(None, a, b, autojunk=False).get_opcodes():
        if tag == 'equal':
            continue
        lo, hi = max(0, i1 - 1), min(len(a), i2 + 1)   # one unchanged line each side, so an insert has an anchor
        o = ''.join(a[lo:hi]); n = ''.join(a[lo:i1] + b[j1:j2] + a[i2:hi])
        if not o or not any(o in h for h in pages.values()):
            return False
        hunks.append((o, n))
    for o, n in hunks:
        for p in pages:
            pages[p] = pages[p].replace(o, n)
    return True


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('out')
    ap.add_argument('--live', default='origin/epa-model')
    ap.add_argument('--test', default='origin/ui-test')
    a = ap.parse_args()
    base = git('merge-base', a.live, a.test).decode().strip()
    changed = [l for l in git('diff', '--name-only', '--no-renames', base, a.test).decode().splitlines()
               if not (l.startswith(DATA) and not l.startswith(TEST_DATA)) and not (l.startswith('board/site/') and os.path.basename(l) in BUILT)
               and not l.startswith('.github/') and l not in ('scripts/test_site.py', 'render.yaml')]
    print(f'ui-test changes {len(changed)} file(s) since it split from live:', *changed, sep='\n  ')

    pages = {p: open(os.path.join(SITE, p)).read() for p in BUILT if os.path.exists(os.path.join(SITE, p))}
    rebuild = False
    for path in changed:
        try:
            new = git('show', f'{a.test}:{path}')
        except subprocess.CalledProcessError:
            new = None   # deleted on ui-test
        full = os.path.join(ROOT, path)
        if new is None:
            if os.path.exists(full):
                os.remove(full)
        else:
            os.makedirs(os.path.dirname(full), exist_ok=True)
            open(full, 'wb').write(new)
        if path.endswith('.py'):
            rebuild = True
        elif path.startswith('board/') and not path.startswith('board/site/'):   # a template glued into built pages
            try:
                old = git('show', f'{a.live}:{path}').decode()
            except subprocess.CalledProcessError:
                old = None
            hit = old is not None and new is not None and any(old in h for h in pages.values())
            if hit:
                for p in pages:
                    pages[p] = pages[p].replace(old, new.decode())
                print(f'  swapped {path} into the built pages')
            elif old is not None and new is not None and swap_hunks(pages, old, new.decode()):
                print(f'  swapped the changed lines of {path} into the built pages')
            else:
                rebuild = True
                print(f'  {path} is not in the built pages word for word: boards will be rebuilt')

    if rebuild:
        env = {k: v for k, v in os.environ.items() if k not in ('ODDS_API_KEY', 'GOONER_AI_KEY', 'ANTHROPIC_API_KEY')}
        for cmd in BUILDS:
            r = subprocess.run([sys.executable, *cmd], cwd=ROOT, env=env)
            print(f'  {" ".join(cmd)}: {"ok" if r.returncode == 0 else "FAILED, that page keeps the live copy"}')
    else:
        for p, h in pages.items():
            open(os.path.join(SITE, p), 'w').write(h)

    when = os.environ.get('TEST_WHEN', '')
    bar = BAR.format(when=f' {when}' if when else '')
    if os.path.exists(a.out):
        shutil.rmtree(a.out)
    shutil.copytree(SITE, a.out)
    for dp, _, fs in os.walk(a.out):
        for f in fs:
            if not f.endswith('.html'):
                continue
            fp = os.path.join(dp, f)
            h = open(fp).read()
            h = re.sub(r'<title>', '<title>TEST · ', h, count=1)
            h = re.sub(r'(<body[^>]*>)', lambda m: m.group(1) + '\n' + bar, h, count=1)
            open(fp, 'w').write(h)
    open(os.path.join(a.out, 'README.md'), 'w').write(
        '# Test site build\n\nMade by .github/workflows/test-site.yml from epa-model + ui-test. Do not edit: every run replaces it.\n')
    print(f'test site written to {a.out} ({"rebuilt boards" if rebuild else "live pages, templates swapped"})')


if __name__ == '__main__':
    main()
