#!/usr/bin/env bash
# Backup host (Thomas, 2026-11-29): upload board/site straight to Cloudflare Pages, so the site still updates when
# GitHub is locked or down (2026-11-28 the account hold stopped every push and Render deploy). The scheduled runs call
# this right after they build their page and BEFORE they push; the Bank Builder workflow calls it after its rebuild.
#
# Needs two settings, never written in code or chat:
#   CLOUDFLARE_API_TOKEN   token with Account > Cloudflare Pages > Edit (Claude: cloud environment variable;
#                          GitHub Actions: repository secret)
#   CLOUDFLARE_ACCOUNT_ID  the Cloudflare account id
# Optional: CF_PAGES_PROJECT (default goonergamble). Without a token it prints a note and exits 0, so runs never fail
# on it. No Odds API calls.
set -u
cd "$(dirname "$0")/.."
if [ -z "${CLOUDFLARE_API_TOKEN:-}" ] || [ -z "${CLOUDFLARE_ACCOUNT_ID:-}" ]; then
  echo "Backup host: CLOUDFLARE_API_TOKEN / CLOUDFLARE_ACCOUNT_ID not set, skipped."
  exit 0
fi
PROJECT="${CF_PAGES_PROJECT:-goonergamble}"
MSG="$(git log -1 --format=%s 2>/dev/null || echo 'board update')"
for i in 1 2 3; do
  if npx --yes wrangler@4.145.0 pages deploy board/site --project-name="$PROJECT" --branch=main \
       --commit-message="${MSG:0:300}" --commit-dirty=true; then
    echo "Backup host: published board/site to Cloudflare Pages ($PROJECT)."
    exit 0
  fi
  sleep $((i * 10))
done
echo "Backup host: Cloudflare Pages upload FAILED after 3 tries (the GitHub/Render copy still updates if the push works)."
exit 1
