'use strict';

const ALARM_NAME = 'bb-pr-refresh';

// ─── Icon Generation ──────────────────────────────────────────────────────────

function createIconData(size) {
  const canvas = new OffscreenCanvas(size, size);
  const ctx = canvas.getContext('2d');

  // Blue rounded background
  const r = size * 0.18;
  ctx.beginPath();
  ctx.moveTo(r, 0);
  ctx.arcTo(size, 0, size, size, r);
  ctx.arcTo(size, size, 0, size, r);
  ctx.arcTo(0, size, 0, 0, r);
  ctx.arcTo(0, 0, size, 0, r);
  ctx.closePath();
  ctx.fillStyle = '#0052CC';
  ctx.fill();

  // PR icon: two branch points + arrow merge
  const lw = Math.max(1, size * 0.08);
  const cr = size * 0.1;
  const padX = size * 0.22;
  const x1 = padX;          // left branch x
  const x2 = size - padX;   // right branch x
  const y1 = size * 0.28;   // top row y
  const y2 = size * 0.72;   // bottom row y

  ctx.strokeStyle = 'white';
  ctx.fillStyle = 'white';
  ctx.lineWidth = lw;
  ctx.lineCap = 'round';

  // Left dot (top)
  ctx.beginPath(); ctx.arc(x1, y1, cr, 0, Math.PI * 2); ctx.fill();
  // Right dot (top)
  ctx.beginPath(); ctx.arc(x2, y1, cr, 0, Math.PI * 2); ctx.fill();
  // Bottom dot (merge point)
  ctx.beginPath(); ctx.arc(x1, y2, cr, 0, Math.PI * 2); ctx.fill();

  // Left vertical line
  ctx.beginPath();
  ctx.moveTo(x1, y1 + cr);
  ctx.lineTo(x1, y2 - cr);
  ctx.stroke();

  // Curve from right branch down to merge point
  ctx.beginPath();
  ctx.moveTo(x2, y1 + cr);
  ctx.bezierCurveTo(x2, y2, x2, y2, x1 + cr, y2);
  ctx.stroke();

  return ctx.getImageData(0, 0, size, size);
}

function setBaseIcon() {
  try {
    chrome.action.setIcon({
      imageData: {
        16: createIconData(16),
        32: createIconData(32),
        48: createIconData(48),
        128: createIconData(128),
      },
    });
  } catch (e) {
    console.error('[BB] setIcon failed:', e);
  }
}

// ─── Storage helpers ──────────────────────────────────────────────────────────

function getSettings() {
  return chrome.storage.sync.get({
    baseUrl: '',
    token: '',
    username: '',
    selectedProjects: [],
    refreshInterval: 5,
    teamMembers: [],
  });
}

// ─── API helpers ──────────────────────────────────────────────────────────────

async function apiFetch(baseUrl, token, path) {
  const url = `${baseUrl.replace(/\/$/, '')}/rest/api/1.0${path}`;
  const resp = await fetch(url, {
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
  });
  if (!resp.ok) {
    const text = await resp.text().catch(() => '');
    throw new Error(`HTTP ${resp.status} — ${text.slice(0, 300)}`);
  }
  return resp.json();
}

async function fetchAllPages(baseUrl, token, basePath) {
  const sep = basePath.includes('?') ? '&' : '?';
  const results = [];
  let start = 0;

  while (true) {
    const data = await apiFetch(baseUrl, token, `${basePath}${sep}start=${start}&limit=100`);
    if (Array.isArray(data.values)) results.push(...data.values);
    if (data.isLastPage) break;
    start = data.nextPageStart ?? start + 100;
  }
  return results;
}

// ─── PR fetching ──────────────────────────────────────────────────────────────

function buildPrUrl(baseUrl, pr) {
  const repo = pr.toRef?.repository;
  if (!repo) return baseUrl;
  return `${baseUrl.replace(/\/$/, '')}/projects/${repo.project?.key}/repos/${repo.slug}/pull-requests/${pr.id}`;
}

function enrichPR(pr, username, baseUrl, teamMembers) {
  const isAuthor = !!username && (
    pr.author?.user?.slug === username ||
    pr.author?.user?.name === username
  );
  const myReviewer = username
    ? (pr.reviewers ?? []).find(
        (r) => r.user?.slug === username || r.user?.name === username
      )
    : null;
  const isTeamMember = !!teamMembers?.length && (
    teamMembers.includes(pr.author?.user?.slug) ||
    teamMembers.includes(pr.author?.user?.name)
  );
  return {
    ...pr,
    isAuthor,
    isReviewer: !!myReviewer,
    myReviewStatus: myReviewer?.status ?? null, // 'APPROVED' | 'NEEDS_WORK' | 'UNAPPROVED'
    isTeamMember,
    prUrl: pr.links?.self?.[0]?.href || buildPrUrl(baseUrl, pr),
  };
}

async function fetchPRs({ baseUrl, token, username, selectedProjects, teamMembers }) {
  if (!selectedProjects?.length) return [];

  // Step 1: repos per ogni progetto selezionato (in parallelo)
  const repoLists = await Promise.all(
    selectedProjects.map((key) =>
      fetchAllPages(baseUrl, token, `/projects/${key}/repos`).catch(() => [])
    )
  );
  const repos = repoLists.flat();

  // Step 2: PR aperte per ogni repo (batch da 6 per non sovraccaricare il server)
  const BATCH = 6;
  const allPRs = [];
  for (let i = 0; i < repos.length; i += BATCH) {
    const batch = repos.slice(i, i + BATCH);
    const results = await Promise.all(
      batch.map((repo) =>
        fetchAllPages(
          baseUrl, token,
          `/projects/${repo.project.key}/repos/${repo.slug}/pull-requests?state=OPEN`
        ).catch(() => [])
      )
    );
    allPRs.push(...results.flat());
  }

  // Step 3: arricchisci con info utente e ordina per data
  return allPRs
    .map((pr) => enrichPR(pr, username, baseUrl, teamMembers))
    .sort((a, b) => (b.updatedDate ?? 0) - (a.updatedDate ?? 0));
}

// ─── Badge update ─────────────────────────────────────────────────────────────

function computeBadgeCount(prs, username) {
  if (!username) return 0;
  return prs.filter((pr) => pr.isReviewer && pr.myReviewStatus === 'UNAPPROVED').length;
}

function computeTeamCount(prs) {
  return prs.filter((pr) => pr.isTeamMember).length;
}

// ─── Main refresh ─────────────────────────────────────────────────────────────

async function refresh() {
  const settings = await getSettings();

  if (!settings.token || !settings.baseUrl) {
    chrome.action.setBadgeText({ text: '' });
    await chrome.storage.local.set({ prs: [], lastUpdated: null, error: null });
    return;
  }

  try {
    const prs = await fetchPRs(settings);
    const needsReview = computeBadgeCount(prs, settings.username);
    const teamCount = computeTeamCount(prs);

    if (needsReview > 0) {
      chrome.action.setBadgeText({ text: String(needsReview) });
      chrome.action.setBadgeBackgroundColor({ color: '#FF4444' });
    } else if (teamCount > 0) {
      chrome.action.setBadgeText({ text: String(teamCount) });
      chrome.action.setBadgeBackgroundColor({ color: '#5243AA' });
    } else {
      chrome.action.setBadgeText({ text: '' });
      chrome.action.setBadgeBackgroundColor({ color: '#0052CC' });
    }
    chrome.action.setBadgeTextColor({ color: '#FFFFFF' });

    await chrome.storage.local.set({ prs, lastUpdated: Date.now(), error: null });
  } catch (err) {
    console.error('[BB] Refresh error:', err);
    chrome.action.setBadgeText({ text: '!' });
    chrome.action.setBadgeBackgroundColor({ color: '#FF8800' });
    await chrome.storage.local.set({ error: err.message, lastUpdated: Date.now() });
  }
}

// ─── Alarm management ─────────────────────────────────────────────────────────

async function setupAlarm() {
  const { refreshInterval } = await getSettings();
  const minutes = Math.max(1, refreshInterval || 5);
  await chrome.alarms.clear(ALARM_NAME);
  chrome.alarms.create(ALARM_NAME, { delayInMinutes: minutes, periodInMinutes: minutes });
}

// ─── Event listeners ──────────────────────────────────────────────────────────

chrome.runtime.onInstalled.addListener(async () => {
  setBaseIcon();
  await setupAlarm();
  await refresh();
});

chrome.runtime.onStartup.addListener(async () => {
  setBaseIcon();
  await setupAlarm();
  await refresh();
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === ALARM_NAME) refresh();
});

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg.type === 'REFRESH') {
    refresh()
      .then(() => sendResponse({ ok: true }))
      .catch((e) => sendResponse({ ok: false, error: e.message }));
    return true; // keep channel open for async response
  }
  if (msg.type === 'SETTINGS_CHANGED') {
    setupAlarm()
      .then(() => refresh())
      .then(() => sendResponse({ ok: true }));
    return true;
  }
});
