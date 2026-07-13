'use strict';

// ─── DOM refs ─────────────────────────────────────────────────────────────────
const elBaseUrl       = document.getElementById('base-url');
const elToken         = document.getElementById('token');
const elUsername      = document.getElementById('username');
const elTeamMembers   = document.getElementById('team-members');
const elRefreshInt    = document.getElementById('refresh-interval');
const elConnStatus    = document.getElementById('connection-status');
const elProjectsSection = document.getElementById('projects-section');
const elProjectsList  = document.getElementById('projects-list');
const elProjectSearch = document.getElementById('project-search');
const elSaveStatus    = document.getElementById('save-status');
const btnTest         = document.getElementById('btn-test');
const btnSave         = document.getElementById('btn-save');
const btnSelectAll    = document.getElementById('btn-select-all');
const btnDeselectAll  = document.getElementById('btn-deselect-all');
const btnToggleToken  = document.getElementById('btn-toggle-token');
const eyeShow         = document.getElementById('eye-show');
const eyeHide         = document.getElementById('eye-hide');

// Loaded project list (for re-filtering)
let allProjects = [];
let selectedProjects = new Set();

// ─── Load saved settings ──────────────────────────────────────────────────────
async function loadSettings() {
  const s = await chrome.storage.sync.get({
    baseUrl: '',
    token: '',
    username: '',
    selectedProjects: [],
    refreshInterval: 5,
    teamMembers: [],
  });

  elBaseUrl.value     = s.baseUrl;
  elToken.value       = s.token;
  elUsername.value    = s.username;
  elTeamMembers.value = s.teamMembers.join('\n');
  elRefreshInt.value  = String(s.refreshInterval);
  selectedProjects    = new Set(s.selectedProjects);

  if (s.baseUrl && s.token) {
    // Auto-load projects
    await loadProjects(s.baseUrl, s.token);
  }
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

async function fetchAllProjects(baseUrl, token) {
  const results = [];
  let start = 0;
  while (true) {
    const data = await apiFetch(baseUrl, token, `/projects?start=${start}&limit=100`);
    if (Array.isArray(data.values)) results.push(...data.values);
    if (data.isLastPage) break;
    start = data.nextPageStart ?? start + 100;
  }
  return results;
}

// ─── Test connection & load projects ─────────────────────────────────────────
async function loadProjects(baseUrl, token) {
  setConnStatus('loading', 'Connecting...');
  btnTest.disabled = true;

  try {
    const projects = await fetchAllProjects(baseUrl, token);
    allProjects = projects.sort((a, b) => a.key.localeCompare(b.key));
    setConnStatus('ok', `Connected. ${projects.length} project${projects.length !== 1 ? 's' : ''} found.`);
    renderProjects(allProjects);
    elProjectsSection.style.display = '';
  } catch (err) {
    setConnStatus('err', `Error: ${err.message}`);
    elProjectsSection.style.display = 'none';
  } finally {
    btnTest.disabled = false;
  }
}

// ─── Render project checkboxes ────────────────────────────────────────────────
function renderProjects(projects) {
  if (!projects.length) {
    elProjectsList.innerHTML = '<div class="loading-projects">Nessun progetto trovato.</div>';
    return;
  }

  elProjectsList.innerHTML = '';
  for (const proj of projects) {
    const item = document.createElement('label');
    item.className = 'project-item';

    const cb = document.createElement('input');
    cb.type    = 'checkbox';
    cb.value   = proj.key;
    cb.checked = selectedProjects.has(proj.key);
    cb.addEventListener('change', () => {
      if (cb.checked) selectedProjects.add(proj.key);
      else selectedProjects.delete(proj.key);
    });

    const info = document.createElement('div');
    info.className = 'project-item-info';
    info.innerHTML =
      `<div><span class="project-item-key">${esc(proj.key)}</span>` +
      `<span class="project-item-name">${esc(proj.name)}</span></div>` +
      (proj.description
        ? `<div class="project-item-desc">${esc(proj.description)}</div>`
        : '');

    item.appendChild(cb);
    item.appendChild(info);
    elProjectsList.appendChild(item);
  }
}

// ─── Project filter ───────────────────────────────────────────────────────────
elProjectSearch.addEventListener('input', () => {
  const q = elProjectSearch.value.toLowerCase().trim();
  const filtered = q
    ? allProjects.filter(
        (p) =>
          p.key.toLowerCase().includes(q) ||
          p.name.toLowerCase().includes(q) ||
          (p.description ?? '').toLowerCase().includes(q)
      )
    : allProjects;
  renderProjects(filtered);
});

// ─── Select / Deselect all ────────────────────────────────────────────────────
btnSelectAll.addEventListener('click', () => {
  allProjects.forEach((p) => selectedProjects.add(p.key));
  renderProjects(allProjects);
});

btnDeselectAll.addEventListener('click', () => {
  selectedProjects.clear();
  renderProjects(allProjects);
});

// ─── Token visibility toggle ──────────────────────────────────────────────────
btnToggleToken.addEventListener('click', () => {
  const isPassword = elToken.type === 'password';
  elToken.type = isPassword ? 'text' : 'password';
  eyeShow.classList.toggle('hidden', isPassword);
  eyeHide.classList.toggle('hidden', !isPassword);
});

// ─── Test button ──────────────────────────────────────────────────────────────
btnTest.addEventListener('click', async () => {
  const baseUrl = elBaseUrl.value.trim();
  const token   = elToken.value.trim();

  if (!baseUrl || !token) {
    setConnStatus('err', 'Please enter the server URL and token first.');
    return;
  }
  await loadProjects(baseUrl, token);
});

// ─── Save ─────────────────────────────────────────────────────────────────────
btnSave.addEventListener('click', async () => {
  const baseUrl     = elBaseUrl.value.trim();
  const token       = elToken.value.trim();
  const username    = elUsername.value.trim();
  const refreshInt  = parseInt(elRefreshInt.value, 10) || 5;
  const teamMembers = elTeamMembers.value
    .split(/[\n,]+/)
    .map((s) => s.trim())
    .filter(Boolean);

  if (!baseUrl || !token) {
    showSaveStatus('err', 'Server URL and token are required.');
    return;
  }

  btnSave.disabled = true;

  try {
    await chrome.storage.sync.set({
      baseUrl,
      token,
      username,
      selectedProjects: [...selectedProjects],
      refreshInterval: refreshInt,
      teamMembers,
    });

    // Notify background to restart alarm and refresh
    chrome.runtime.sendMessage({ type: 'SETTINGS_CHANGED' });

    showSaveStatus('ok', 'Settings saved. Refreshing...');
  } catch (err) {
    showSaveStatus('err', `Save failed: ${err.message}`);
  } finally {
    btnSave.disabled = false;
  }
});

// ─── Status helpers ───────────────────────────────────────────────────────────
function setConnStatus(type, msg) {
  elConnStatus.className = `status-msg ${type}`;
  elConnStatus.textContent = msg;
}

function showSaveStatus(type, msg) {
  elSaveStatus.className = `save-status ${type}`;
  elSaveStatus.textContent = msg;
  setTimeout(() => {
    elSaveStatus.className = 'save-status';
    elSaveStatus.textContent = '';
  }, 4000);
}

function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// ─── Init ─────────────────────────────────────────────────────────────────────
document.addEventListener('DOMContentLoaded', loadSettings);
