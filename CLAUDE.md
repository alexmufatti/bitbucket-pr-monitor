# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

A Manifest V3 Chrome extension ("Bitbucket PR Monitor") that polls a self-hosted Bitbucket Server (Data Center) instance via its REST API and shows open pull requests the user is involved in, with a badge count for PRs awaiting their review. No build step, no bundler, no dependencies — plain HTML/CSS/JS loaded directly by Chrome.

## Commands

```bash
make pack        # zip manifest.json + background.js + popup/options files into dist/bitbucket-pr-monitor-v<version>.zip
make clean        # remove dist/
make bump-patch   # bump patch version in manifest.json, then pack
make bump-minor   # bump minor version in manifest.json, then pack
```

There is no test suite, linter, or build process. To manually verify changes, load the repo directory as an unpacked extension via `chrome://extensions` (Developer mode → "Load unpacked").

## Architecture

Three independent surfaces share no code (everything is duplicated on purpose since there's no bundler):

- **`background.js`** — MV3 service worker, the only place that talks to the Bitbucket REST API (`/rest/api/1.0`). Owns:
  - `chrome.alarms` based polling loop (`ALARM_NAME = 'bb-pr-refresh'`), interval from `settings.refreshInterval`.
  - Fetching: for each selected project, list repos, then list `state=OPEN` PRs per repo (paginated via `start`/`limit`/`isLastPage`, batched 6 repos at a time to avoid hammering the server).
  - Enriching each PR with `isAuthor` / `isReviewer` / `myReviewStatus` relative to the configured `username`, and a resolved `prUrl`.
  - Writing results to `chrome.storage.local` (`{ prs, lastUpdated, error }`) and setting the toolbar badge (red count = PRs needing the user's review, blue count = total open PRs otherwise).
  - Drawing its own toolbar icon at runtime via `OffscreenCanvas` (no static icon asset).
  - Listening for `{ type: 'REFRESH' }` and `{ type: 'SETTINGS_CHANGED' }` runtime messages (sent by the popup/options pages) to trigger an on-demand refresh or restart the alarm.
- **`popup.js`/`popup.html`/`popup.css`** — the toolbar popup UI. Reads cached data from `chrome.storage.local`, groups PRs by project → repo, and renders them. Never calls the Bitbucket API directly; always goes through `background.js` via the `REFRESH` message. Has an "All" / "Mine" filter tab (mine = author or reviewer).
- **`options.js`/`options.html`/`options.css`** — settings page. Reads/writes `chrome.storage.sync` (`baseUrl`, `token`, `username`, `selectedProjects`, `refreshInterval`). Has its own duplicate copy of the Bitbucket API fetch/pagination logic (used only to test the connection and list projects to check off). After saving, sends `{ type: 'SETTINGS_CHANGED' }` so the background worker restarts its alarm and refreshes immediately.

### Storage split

- `chrome.storage.sync` — user configuration (server URL, auth token, username, selected project keys, refresh interval in minutes, `teamMembers` — usernames/slugs highlighted in the popup as teammates' PRs).
- `chrome.storage.local` — cached fetch results (`prs`, `lastUpdated`, `error`), read directly by the popup for instant render without re-fetching.

### Auth

Bitbucket personal access token sent as `Authorization: Bearer <token>` on every request. No OAuth flow.

### Conventions worth preserving

- Comments/log strings in this file mix English and Italian (existing style); don't feel obligated to normalize.
- All dynamic HTML built via string templates must go through the local `esc()` helper (present in both `popup.js` and `options.js`) to avoid XSS from PR titles/branch names/usernames coming back from the API.
- `SOURCES` in the `Makefile` must be kept in sync with any new top-level file that needs to ship in the packed zip.
