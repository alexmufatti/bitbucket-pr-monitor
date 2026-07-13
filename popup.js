'use strict';

// ─── DOM refs ─────────────────────────────────────────────────────────────────
const $ = (id) => document.getElementById(id);

const elLoading    = $('state-loading');
const elEmpty      = $('state-empty');
const elError      = $('state-error');
const elErrorText  = $('error-text');
const elNoPRs      = $('state-no-prs');
const elPRList     = $('pr-list');
const elSummary    = $('summary');
const elFilterBar  = $('filter-bar');
const elFilterCount = $('filter-count');
const elFooter     = $('footer');
const elLastUpd    = $('last-updated');
const btnRefresh   = $('btn-refresh');
const btnSettings  = $('btn-settings');
const tabAll       = $('tab-all');
const tabMine      = $('tab-mine');

// ─── State ────────────────────────────────────────────────────────────────────
let allPRs = [];
let currentUsername = '';
let filterMode = 'all'; // 'all' | 'mine'

// ─── Init ─────────────────────────────────────────────────────────────────────
document.addEventListener('DOMContentLoaded', async () => {
  const settings = await chrome.storage.sync.get({ baseUrl: '', token: '', username: '' });
  currentUsername = settings.username;

  if (!settings.baseUrl || !settings.token) {
    showState('empty');
    return;
  }

  const local = await chrome.storage.local.get({ prs: null, lastUpdated: null, error: null });

  if (local.error && !local.prs?.length) {
    showError(local.error);
    return;
  }

  if (local.prs !== null) {
    allPRs = local.prs;
    applyFilter();
    if (local.lastUpdated) updateFooter(local.lastUpdated);
  } else {
    showState('loading');
    await triggerRefresh();
  }
});

// ─── Filter toggle ────────────────────────────────────────────────────────────
tabAll.addEventListener('click', () => setFilter('all'));
tabMine.addEventListener('click', () => setFilter('mine'));

function setFilter(mode) {
  filterMode = mode;
  tabAll.classList.toggle('active', mode === 'all');
  tabMine.classList.toggle('active', mode === 'mine');
  applyFilter();
}

function applyFilter() {
  const prs = filterMode === 'mine'
    ? allPRs.filter((pr) => pr.isAuthor || pr.isReviewer)
    : allPRs;
  renderPRs(prs);
}

// ─── Buttons ──────────────────────────────────────────────────────────────────
btnRefresh.addEventListener('click', async () => {
  btnRefresh.classList.add('spinning');
  btnRefresh.disabled = true;
  await triggerRefresh();
  btnRefresh.classList.remove('spinning');
  btnRefresh.disabled = false;
});

btnSettings.addEventListener('click', () => {
  chrome.runtime.openOptionsPage();
  window.close();
});

$('btn-go-settings')?.addEventListener('click', () => {
  chrome.runtime.openOptionsPage();
  window.close();
});

$('btn-retry')?.addEventListener('click', async () => {
  showState('loading');
  await triggerRefresh();
});

// ─── Refresh ──────────────────────────────────────────────────────────────────
async function triggerRefresh() {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage({ type: 'REFRESH' }, async () => {
      const local = await chrome.storage.local.get({ prs: [], lastUpdated: null, error: null });
      if (local.error && !local.prs?.length) {
        showError(local.error);
      } else {
        allPRs = local.prs || [];
        applyFilter();
        if (local.lastUpdated) updateFooter(local.lastUpdated);
      }
      resolve();
    });
  });
}

// ─── Render ───────────────────────────────────────────────────────────────────
function renderPRs(prs) {
  const username = currentUsername;

  // Summary (sempre sui dati globali, non filtrati)
  const pendingReview = allPRs.filter(
    (pr) => pr.isReviewer && pr.myReviewStatus === 'UNAPPROVED'
  ).length;
  elSummary.innerHTML =
    `<span>Needs review: <strong>${pendingReview}</strong></span>` +
    `<span>Total open: <strong>${allPRs.length}</strong></span>`;
  elSummary.classList.remove('hidden');

  // Filter bar (mostra solo se c'è uno username configurato)
  if (username) {
    elFilterBar.classList.remove('hidden');
    const mineCount = allPRs.filter((pr) => pr.isAuthor || pr.isReviewer).length;
    elFilterCount.textContent = filterMode === 'mine'
      ? `${prs.length} of ${mineCount}`
      : `${prs.length} total`;
  }

  if (!prs.length) {
    elPRList.classList.add('hidden');
    elNoPRs.classList.remove('hidden');
    elFooter.classList.remove('hidden');
    elLoading.classList.add('hidden');
    elEmpty.classList.add('hidden');
    elError.classList.add('hidden');
    return;
  }

  // Raggruppa per progetto → repo
  const grouped = new Map();
  for (const pr of prs) {
    const repo = pr.toRef?.repository ?? {};
    const proj = repo.project ?? {};
    const projKey  = proj.key  ?? '—';
    const projName = proj.name ?? projKey;
    const repoSlug = repo.slug ?? '—';

    if (!grouped.has(projKey)) grouped.set(projKey, { name: projName, repos: new Map() });
    const repoMap = grouped.get(projKey).repos;
    if (!repoMap.has(repoSlug)) repoMap.set(repoSlug, []);
    repoMap.get(repoSlug).push(pr);
  }

  elPRList.innerHTML = '';
  for (const [projKey, { name: projName, repos }] of grouped) {
    const projEl = document.createElement('div');
    projEl.className = 'project-group';
    projEl.innerHTML =
      `<div class="project-header">` +
      `<span class="project-key">${esc(projKey)}</span>` +
      `<span class="project-name">${esc(projName)}</span>` +
      `</div>`;

    for (const [repoSlug, repoPRs] of repos) {
      const repoEl = document.createElement('div');
      repoEl.className = 'repo-group';
      repoEl.innerHTML =
        `<div class="repo-header">` +
        `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M9 19c-5 1.5-5-2.5-7-3m14 6v-3.87a3.37 3.37 0 0 0-.94-2.61c3.14-.35 6.44-1.54 6.44-7A5.44 5.44 0 0 0 20 4.77 5.07 5.07 0 0 0 19.91 1S18.73.65 16 2.48a13.38 13.38 0 0 0-7 0C6.27.65 5.09 1 5.09 1A5.07 5.07 0 0 0 5 4.77a5.44 5.44 0 0 0-1.5 3.78c0 5.42 3.3 6.61 6.44 7A3.37 3.37 0 0 0 9 18.13V22"/></svg>` +
        `${esc(repoSlug)}` +
        `</div>`;

      for (const pr of repoPRs) {
        repoEl.appendChild(buildPRItem(pr, username));
      }
      projEl.appendChild(repoEl);
    }
    elPRList.appendChild(projEl);
  }

  showState('list');
}

function buildPRItem(pr, username) {
  const needsMyReview = pr.isReviewer && pr.myReviewStatus === 'UNAPPROVED';
  const isTeamPr = pr.isTeamMember && !pr.isAuthor;

  const a = document.createElement('a');
  a.className = 'pr-item' +
    (needsMyReview ? ' needs-review' : '') +
    (isTeamPr ? ' team-pr' : '');
  a.href = pr.prUrl || '#';
  a.target = '_blank';
  a.rel = 'noopener noreferrer';

  const authorName = pr.author?.user?.displayName ?? pr.author?.user?.name ?? '?';
  const fromBranch = pr.fromRef?.displayId ?? '—';
  const toBranch   = pr.toRef?.displayId ?? '—';
  const elapsed    = timeAgo(pr.updatedDate ?? pr.createdDate);

  // Reviewer dots
  const reviewers = pr.reviewers ?? [];
  const dotsHtml = reviewers.map((r) => {
    const name = r.user?.displayName ?? r.user?.name ?? '?';
    const cls = r.status === 'APPROVED' ? 'dot-approved'
              : r.status === 'NEEDS_WORK' ? 'dot-needs-work'
              : 'dot-unapproved';
    const symbol = r.status === 'APPROVED' ? '✓'
                 : r.status === 'NEEDS_WORK' ? '✗'
                 : initials2(name);
    return `<span class="reviewer-dot ${cls}" title="${esc(name)}: ${r.status ?? 'UNAPPROVED'}">${symbol}</span>`;
  }).join('');

  // My status badge (solo se username configurato)
  let myStatusHtml = '';
  if (username) {
    if (pr.isAuthor && !pr.isReviewer) {
      myStatusHtml = `<span class="my-status author">Author</span>`;
    } else if (pr.isReviewer) {
      if (pr.myReviewStatus === 'APPROVED') {
        myStatusHtml = `<span class="my-status approved">Approved</span>`;
      } else if (pr.myReviewStatus === 'NEEDS_WORK') {
        myStatusHtml = `<span class="my-status needs-work">Changes requested</span>`;
      } else {
        myStatusHtml = `<span class="my-status needs-review">Review needed</span>`;
      }
    }
  }

  const teamBadgeHtml = isTeamPr ? `<span class="my-status team">Team</span>` : '';

  a.innerHTML =
    `<div class="pr-top">` +
      `<span class="pr-id">#${pr.id}</span>` +
      `<span class="pr-title">${esc(pr.title)}</span>` +
    `</div>` +
    `<div class="pr-meta">` +
      `<span class="pr-author">` +
        `<span class="avatar">${initials2(authorName)}</span>` +
        `${esc(authorName)}` +
      `</span>` +
      `<span class="pr-branch">` +
        `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 3v12M6 9l4-4m-4 4 4 4M18 21v-6M18 15l-4 4m4-4 4 4"/></svg>` +
        `${esc(fromBranch)} → ${esc(toBranch)}` +
      `</span>` +
      (reviewers.length ? `<span class="reviewers">${dotsHtml}</span>` : '') +
      myStatusHtml +
      teamBadgeHtml +
      `<span class="pr-time">${elapsed}</span>` +
    `</div>`;

  return a;
}

// ─── State helpers ────────────────────────────────────────────────────────────
function showState(state) {
  elLoading.classList.add('hidden');
  elEmpty.classList.add('hidden');
  elError.classList.add('hidden');
  elNoPRs.classList.add('hidden');
  elPRList.classList.add('hidden');
  elSummary.classList.add('hidden');
  elFilterBar.classList.add('hidden');
  elFooter.classList.add('hidden');

  if (state === 'loading') elLoading.classList.remove('hidden');
  else if (state === 'empty') elEmpty.classList.remove('hidden');
  else if (state === 'no-prs') elNoPRs.classList.remove('hidden');
  else if (state === 'list') {
    elPRList.classList.remove('hidden');
    elSummary.classList.remove('hidden');
    if (currentUsername) elFilterBar.classList.remove('hidden');
    elFooter.classList.remove('hidden');
  }
}

function showError(msg) {
  elErrorText.textContent = msg;
  elLoading.classList.add('hidden');
  elError.classList.remove('hidden');
}

function updateFooter(ts) {
  elLastUpd.textContent = `Updated: ${new Date(ts).toLocaleTimeString('en-US')}`;
  elFooter.classList.remove('hidden');
}

// ─── Utilities ────────────────────────────────────────────────────────────────
function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function initials2(name) {
  const parts = name.trim().split(/\s+/);
  if (parts.length >= 2) return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  return name.slice(0, 2).toUpperCase();
}

function timeAgo(ms) {
  if (!ms) return '';
  const diff = Date.now() - ms;
  const m = Math.floor(diff / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.floor(h / 24);
  return `${d}d ago`;
}
