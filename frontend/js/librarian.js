/* ---------- AUTH (top of file, runs first) ---------- */
const TOKEN_KEY = 'librarianToken';

function getToken() { return sessionStorage.getItem(TOKEN_KEY); }
function setToken(t) { sessionStorage.setItem(TOKEN_KEY, t); }
function clearToken() { sessionStorage.removeItem(TOKEN_KEY); }

const originalFetch = window.fetch.bind(window);
const PUBLIC_API = ['/api/auth/login'];
window.fetch = function(input, init = {}) {
  const url = typeof input === 'string' ? input : input.url;
  const isApi = url && url.startsWith('/api/');
  const isPublic = isApi && PUBLIC_API.some(p => url === p || url.startsWith(p + '?'));
  if (isApi && !isPublic) {
    const token = getToken();
    if (token) {
      init.headers = Object.assign({}, init.headers || {}, { Authorization: 'Bearer ' + token });
    }
  }
  return originalFetch(input, init).then(res => {
    if (res.status === 401 && isApi && !isPublic) {
      clearToken();
      showLogin();
    }
    return res;
  });
};

const authModal = document.getElementById('authModal');
const appMain = document.getElementById('appMain');
const logoutBtn = document.getElementById('logoutBtn');
const changePinBtn = document.getElementById('changePinBtn');
const screens = {
  login: document.getElementById('screen-login')
};
function showScreen(name) {
  Object.entries(screens).forEach(([k, el]) => { if (el) el.classList.toggle('hidden', k !== name); });
}
function showLogin() {
  authModal.classList.add('active');
  appMain.classList.add('hidden');
  if (logoutBtn) logoutBtn.classList.add('hidden');
  if (changePinBtn) changePinBtn.classList.add('hidden');
  showScreen('login');
  resetPinEntry();
}
function hideLogin() {
  authModal.classList.remove('active');
  appMain.classList.remove('hidden');
  if (logoutBtn) logoutBtn.classList.remove('hidden');
  if (changePinBtn) changePinBtn.classList.remove('hidden');
}

async function verifyExistingToken() {
  if (!getToken()) { showLogin(); return false; }
  try {
    const res = await originalFetch('/api/auth/me', { headers: { Authorization: 'Bearer ' + getToken() } });
    if (!res.ok) { clearToken(); showLogin(); return false; }
    hideLogin();
    return true;
  } catch {
    showLogin();
    return false;
  }
}

/* ---------- PIN DIAL PAD (login) ---------- */
const pinDisplay = document.getElementById('pinDisplay');
const pinPad = document.getElementById('pinPad');
const pinDots = pinDisplay ? pinDisplay.querySelectorAll('.pin-dot') : [];
let pinBuffer = '';
let pinSubmitting = false;

function renderPinDisplay() {
  pinDots.forEach((dot, i) => {
    dot.classList.toggle('filled', i < pinBuffer.length);
    dot.classList.remove('error');
  });
}
function resetPinEntry() {
  pinBuffer = '';
  pinSubmitting = false;
  renderPinDisplay();
  const msg = document.getElementById('loginMessage');
  if (msg) { msg.textContent = ''; msg.className = 'form-message'; }
}
function flashPinError() {
  pinDots.forEach(d => d.classList.add('error'));
  setTimeout(resetPinEntry, 600);
}

async function submitPin() {
  if (pinSubmitting) return;
  pinSubmitting = true;
  const msg = document.getElementById('loginMessage');
  msg.textContent = 'Checking…'; msg.className = 'form-message';
  try {
    const res = await originalFetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: pinBuffer })
    });
    const data = await res.json();
    if (!res.ok) {
      msg.textContent = data.error || 'Incorrect PIN';
      msg.className = 'form-message error';
      flashPinError();
      return;
    }
    setToken(data.token);
    msg.textContent = '';
    hideLogin();
    showToast('Welcome back!', 'ok');
    loadStats(); loadPending();
  } catch {
    msg.textContent = 'Network error';
    msg.className = 'form-message error';
    flashPinError();
  } finally {
    pinSubmitting = false;
  }
}

function appendDigit(d) {
  if (pinBuffer.length >= 4 || pinSubmitting) return;
  pinBuffer += d;
  renderPinDisplay();
  if (pinBuffer.length === 4) setTimeout(submitPin, 120);
}
function backspaceDigit() {
  if (pinSubmitting) return;
  pinBuffer = pinBuffer.slice(0, -1);
  renderPinDisplay();
}

if (pinPad) {
  pinPad.querySelectorAll('.pin-key[data-digit]').forEach(btn => {
    btn.addEventListener('click', () => appendDigit(btn.dataset.digit));
  });
  document.getElementById('pinBack').addEventListener('click', backspaceDigit);
  document.getElementById('pinClear').addEventListener('click', resetPinEntry);
}
document.addEventListener('keydown', (e) => {
  if (!authModal.classList.contains('active')) return;
  if (!screens.login || screens.login.classList.contains('hidden')) return;
  if (e.key >= '0' && e.key <= '9') { appendDigit(e.key); e.preventDefault(); }
  else if (e.key === 'Backspace') { backspaceDigit(); e.preventDefault(); }
  else if (e.key === 'Escape') { resetPinEntry(); }
});

/* ---------- HAMBURGER MENU ---------- */
const menuBtn = document.getElementById('menuBtn');
const menuDropdown = document.getElementById('menuDropdown');
function toggleMenu(force) {
  if (!menuBtn || !menuDropdown) return;
  const open = force != null ? force : menuDropdown.classList.contains('hidden');
  menuDropdown.classList.toggle('hidden', !open);
  menuBtn.classList.toggle('active', open);
  menuBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
}
if (menuBtn) {
  menuBtn.addEventListener('click', (e) => { e.stopPropagation(); toggleMenu(); });
}
document.addEventListener('click', (e) => {
  if (!menuDropdown) return;
  if (!menuDropdown.contains(e.target) && e.target !== menuBtn) toggleMenu(false);
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') toggleMenu(false); });

/* ---------- OVERDUE MODAL ---------- */
const overdueModal = document.getElementById('overdueModal');
const overdueList = document.getElementById('overdueList');
const overdueClose = document.getElementById('overdueClose');

async function openOverdueModal() {
  toggleMenu(false);
  overdueList.innerHTML = '<p class="empty">Loading&hellip;</p>';
  overdueModal.classList.remove('hidden');
  const res = await fetch('/api/issued?active=true');
  const items = await res.json();
  const now = Date.now();
  const overdueItems = items.filter(i => new Date(i.dueDate).getTime() < now);
  if (!overdueItems.length) {
    overdueList.innerHTML = '<p class="empty">No overdue books. All good!</p>';
    return;
  }
  overdueList.innerHTML = `
    <table class="data-table">
      <thead><tr><th>Borrower</th><th>Book</th><th>Phone</th><th>Due</th><th>Overdue</th><th>Call</th></tr></thead>
      <tbody>
        ${overdueItems.map(i => {
          const days = Math.ceil((now - new Date(i.dueDate).getTime()) / (1000*60*60*24));
          const telHref = 'tel:' + i.borrowerPhone.replace(/[^0-9+]/g, '');
          return `
            <tr>
              <td data-label="Borrower"><strong>${escapeHtml(i.borrowerName)}</strong></td>
              <td data-label="Book"><strong>${escapeHtml(i.bookTitle)}</strong><br><span class="muted small">${escapeHtml(i.bookAuthor || '')}</span></td>
              <td class="mono" data-label="Phone">${escapeHtml(i.borrowerPhone)}</td>
              <td data-label="Due">${fmtDate(i.dueDate)}</td>
              <td data-label="Overdue"><span class="status overdue">${days}d</span></td>
              <td class="actions" data-label="Call">
                <a class="btn primary small" href="${telHref}">&#128222; Call</a>
              </td>
            </tr>
          `;
        }).join('')}
      </tbody>
    </table>
  `;
}
function closeOverdueModal() { overdueModal.classList.add('hidden'); }
if (overdueClose) overdueClose.addEventListener('click', closeOverdueModal);
if (overdueModal) overdueModal.addEventListener('click', (e) => { if (e.target === overdueModal) closeOverdueModal(); });

/* ---------- CHANGE PIN ---------- */
const changePinModal = document.getElementById('changePinModal');
const changePinForm = document.getElementById('changePinForm');
const changePinClose = document.getElementById('changePinClose');
const cancelChangePin = document.getElementById('cancelChangePin');
const changePinMessage = document.getElementById('changePinMessage');

function openChangePin() {
  changePinForm.reset();
  changePinMessage.textContent = '';
  changePinMessage.className = 'form-message';
  changePinModal.classList.remove('hidden');
}
function closeChangePin() { changePinModal.classList.add('hidden'); }

if (changePinBtn) changePinBtn.addEventListener('click', () => { toggleMenu(false); openChangePin(); });
if (changePinClose) changePinClose.addEventListener('click', closeChangePin);
if (cancelChangePin) cancelChangePin.addEventListener('click', closeChangePin);
if (changePinModal) {
  changePinModal.addEventListener('click', (e) => { if (e.target === changePinModal) closeChangePin(); });
}

if (changePinForm) {
  changePinForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(changePinForm);
    const currentPin = fd.get('currentPin');
    const newPin = fd.get('newPin');
    const confirmPin = fd.get('confirmPin');
    changePinMessage.textContent = ''; changePinMessage.className = 'form-message';
    if (!/^\d{4}$/.test(newPin)) {
      changePinMessage.textContent = 'New PIN must be 4 digits';
      changePinMessage.className = 'form-message error';
      return;
    }
    if (newPin !== confirmPin) {
      changePinMessage.textContent = 'New PIN entries do not match';
      changePinMessage.className = 'form-message error';
      return;
    }
    try {
      const res = await fetch('/api/auth/change-pin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ currentPin, newPin })
      });
      const data = await res.json();
      if (!res.ok) {
        changePinMessage.textContent = data.error || 'Could not change PIN';
        changePinMessage.className = 'form-message error';
        return;
      }
      changePinMessage.textContent = 'PIN updated. Use it on next sign-in.';
      changePinMessage.className = 'form-message ok';
      showToast('PIN updated', 'ok');
      setTimeout(closeChangePin, 1200);
    } catch {
      changePinMessage.textContent = 'Network error';
      changePinMessage.className = 'form-message error';
    }
  });
}

if (logoutBtn) {
  logoutBtn.addEventListener('click', () => {
    clearToken();
    window.location.href = '/index.html';
  });
}

/* ---------- ORIGINAL APP CODE ---------- */

const statsRow = document.getElementById('statsRow');
const pendingList = document.getElementById('pendingList');
const requestsList = document.getElementById('requestsList');
const issuedList = document.getElementById('issuedList');
const catalogueList = document.getElementById('catalogueList');
const issuedSearch = document.getElementById('issuedSearch');
const activeOnly = document.getElementById('activeOnly');
const addBookForm = document.getElementById('addBookForm');
const addMessage = document.getElementById('addMessage');
const toast = document.getElementById('toast');
const countPending = document.getElementById('countPending');
const countRequests = document.getElementById('countRequests');
const countIssued = document.getElementById('countIssued');
const refreshPending = document.getElementById('refreshPending');
const refreshRequests = document.getElementById('refreshRequests');

let toastTimer = null;
function showToast(msg, kind) {
  toast.textContent = msg;
  toast.className = 'toast ' + (kind || 'info');
  toast.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.add('hidden'), 3000);
}

function escapeHtml(str) {
  return String(str == null ? '' : str).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

function fmtDateTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  return d.toLocaleString(undefined, { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function fmtDate(iso) {
  if (!iso) return '';
  return new Date(iso).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

function daysUntil(iso) {
  if (!iso) return null;
  const ms = new Date(iso).getTime() - Date.now();
  return Math.ceil(ms / (1000 * 60 * 60 * 24));
}

document.querySelectorAll('.tab').forEach(tab => {
  tab.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
    document.querySelectorAll('.tab-panel').forEach(p => p.classList.add('hidden'));
    tab.classList.add('active');
    document.getElementById('panel-' + tab.dataset.tab).classList.remove('hidden');
    if (tab.dataset.tab === 'issued') loadIssued();
    if (tab.dataset.tab === 'catalogue') loadCatalogue();
    if (tab.dataset.tab === 'pending') loadPending();
    if (tab.dataset.tab === 'requests') loadRequests();
  });
});

async function loadStats() {
  const res = await fetch('/api/stats');
  const s = await res.json();
  const pendingWarn = s.pendingApplications > 0 ? 'warn' : '';
  const reqWarn = (s.pendingBookRequests || 0) > 0 ? 'warn' : '';
  const overdueDanger = s.overdue > 0 ? 'danger' : '';
  statsRow.innerHTML = `
    <button type="button" class="stat-card clickable" data-target="catalogue"><div class="stat-num">${s.uniqueTitles}</div><div class="stat-label">Unique books</div></button>
    <button type="button" class="stat-card clickable" data-target="catalogue"><div class="stat-num">${s.totalBooks}</div><div class="stat-label">Total books</div></button>
    <button type="button" class="stat-card clickable" data-target="catalogue"><div class="stat-num">${s.availableNow}</div><div class="stat-label">Available now</div></button>
    <button type="button" class="stat-card clickable ${pendingWarn}" data-target="pending"><div class="stat-num">${s.pendingApplications}</div><div class="stat-label">Pending</div></button>
    <button type="button" class="stat-card clickable ${reqWarn}" data-target="requests"><div class="stat-num">${s.pendingBookRequests || 0}</div><div class="stat-label">New Book Req</div></button>
    <button type="button" class="stat-card clickable" data-target="issued"><div class="stat-num">${s.activeIssues}</div><div class="stat-label">Out on loan</div></button>
    <button type="button" class="stat-card clickable ${overdueDanger}" data-target="overdue"><div class="stat-num">${s.overdue}</div><div class="stat-label">Overdue</div></button>
  `;
  statsRow.querySelectorAll('.stat-card.clickable').forEach(btn => {
    btn.addEventListener('click', () => handleStatClick(btn.dataset.target));
  });
  countPending.textContent = s.pendingApplications;
  countRequests.textContent = s.pendingBookRequests || 0;
  countIssued.textContent = s.activeIssues;
}

function activateTab(name) {
  const tab = document.querySelector(`.tab[data-tab="${name}"]`);
  if (tab) tab.click();
}

function handleStatClick(target) {
  if (target === 'overdue') return openOverdueModal();
  activateTab(target);
}

async function loadPending() {
  const res = await fetch('/api/applications?status=pending');
  const apps = await res.json();
  if (!apps.length) {
    pendingList.innerHTML = '<p class="empty">No pending applications. All caught up.</p>';
    return;
  }
  pendingList.innerHTML = `
    <table class="data-table">
      <thead>
        <tr>
          <th>Reference</th><th>Book</th><th>Applicant</th><th>Phone</th><th>Email</th><th>Applied</th><th>Action</th>
        </tr>
      </thead>
      <tbody>
        ${apps.map(a => `
          <tr data-id="${a.id}">
            <td class="mono" data-label="Reference">${a.id}</td>
            <td data-label="Book"><strong>${escapeHtml(a.bookTitle)}</strong><br><span class="muted small">${escapeHtml(a.bookAuthor || '')}</span></td>
            <td data-label="Applicant">${escapeHtml(a.userName)}</td>
            <td class="mono" data-label="Phone">${escapeHtml(a.userPhone)}</td>
            <td data-label="Email">${escapeHtml(a.userEmail) || '<span class="muted">&mdash;</span>'}</td>
            <td data-label="Applied">${fmtDateTime(a.appliedAt)}</td>
            <td class="actions" data-label="Action">
              <button class="btn primary small approve-btn" data-id="${a.id}">Approve</button>
              <button class="btn danger small reject-btn" data-id="${a.id}">Reject</button>
            </td>
          </tr>
        `).join('')}
      </tbody>
    </table>
  `;
  pendingList.querySelectorAll('.approve-btn').forEach(b => b.addEventListener('click', () => approve(b.dataset.id)));
  pendingList.querySelectorAll('.reject-btn').forEach(b => b.addEventListener('click', () => reject(b.dataset.id)));
}

async function approve(id) {
  const res = await fetch(`/api/applications/${id}/approve`, { method: 'POST' });
  const data = await res.json();
  if (!res.ok) { showToast(data.error || 'Approval failed', 'error'); return; }
  showToast(`Approved. Due ${fmtDate(data.dueDate)}.`, 'ok');
  loadPending(); loadStats();
}

async function reject(id) {
  if (!confirm('Reject this application?')) return;
  const res = await fetch(`/api/applications/${id}/reject`, { method: 'POST' });
  const data = await res.json();
  if (!res.ok) { showToast(data.error || 'Reject failed', 'error'); return; }
  showToast('Application rejected.', 'info');
  loadPending(); loadStats();
}

async function loadRequests() {
  const res = await fetch('/api/book-requests');
  const items = await res.json();
  if (!items.length) {
    requestsList.innerHTML = '<p class="empty">No book requests yet.</p>';
    return;
  }
  requestsList.innerHTML = `
    <table class="data-table">
      <thead>
        <tr>
          <th>Ref</th><th>Requested Book</th><th>Author</th><th>Notes</th>
          <th>Requested by</th><th>Phone</th><th>Email</th><th>When</th>
          <th>Status</th><th>Action</th>
        </tr>
      </thead>
      <tbody>
        ${items.map(r => `
          <tr>
            <td class="mono" data-label="Ref">${r.id}</td>
            <td data-label="Requested Book"><strong>${escapeHtml(r.title)}</strong></td>
            <td data-label="Author">${escapeHtml(r.author) || '<span class="muted">&mdash;</span>'}</td>
            <td data-label="Notes">${r.notes ? escapeHtml(r.notes) : '<span class="muted">&mdash;</span>'}</td>
            <td data-label="Requested by">${escapeHtml(r.userName)}</td>
            <td class="mono" data-label="Phone">${escapeHtml(r.userPhone)}</td>
            <td data-label="Email">${escapeHtml(r.userEmail) || '<span class="muted">&mdash;</span>'}</td>
            <td data-label="When">${fmtDateTime(r.requestedAt)}</td>
            <td data-label="Status"><span class="status ${r.status}">${r.status}</span></td>
            <td class="actions" data-label="Action">
              ${r.status === 'pending' ? `
                <button class="btn primary small req-status-btn" data-id="${r.id}" data-status="approved">Approve</button>
                <button class="btn danger small req-status-btn" data-id="${r.id}" data-status="rejected">Reject</button>
              ` : ''}
              ${r.status === 'approved' ? `
                <button class="btn primary small req-status-btn" data-id="${r.id}" data-status="fulfilled">Mark Fulfilled</button>
              ` : ''}
              ${(r.status === 'rejected' || r.status === 'fulfilled') ? `
                <button class="btn ghost small req-status-btn" data-id="${r.id}" data-status="pending">Reopen</button>
                <button class="btn danger small req-delete-btn" data-id="${r.id}">Delete</button>
              ` : ''}
            </td>
          </tr>
        `).join('')}
      </tbody>
    </table>
  `;
  requestsList.querySelectorAll('.req-status-btn').forEach(b =>
    b.addEventListener('click', () => updateRequestStatus(b.dataset.id, b.dataset.status))
  );
  requestsList.querySelectorAll('.req-delete-btn').forEach(b =>
    b.addEventListener('click', () => deleteRequest(b.dataset.id))
  );
}

async function updateRequestStatus(id, status) {
  const res = await fetch(`/api/book-requests/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ status })
  });
  const data = await res.json();
  if (!res.ok) { showToast(data.error || 'Update failed', 'error'); return; }
  showToast(`Request marked ${status}.`, 'ok');
  loadRequests(); loadStats();
}

async function deleteRequest(id) {
  if (!confirm('Delete this request permanently?')) return;
  const res = await fetch(`/api/book-requests/${id}`, { method: 'DELETE' });
  if (!res.ok) { showToast('Delete failed', 'error'); return; }
  showToast('Request deleted.', 'info');
  loadRequests(); loadStats();
}

async function loadIssued() {
  const params = new URLSearchParams();
  const q = issuedSearch.value.trim();
  if (q) params.set('q', q);
  if (activeOnly.checked) params.set('active', 'true');
  const res = await fetch('/api/issued?' + params.toString());
  const items = await res.json();
  if (!items.length) {
    issuedList.innerHTML = '<p class="empty">No matching issued records.</p>';
    return;
  }
  issuedList.innerHTML = `
    <table class="data-table">
      <thead>
        <tr><th>Book</th><th>Borrower</th><th>Phone</th><th>Issued</th><th>Due</th><th>Status</th><th>Action</th></tr>
      </thead>
      <tbody>
        ${items.map(i => {
          const days = daysUntil(i.dueDate);
          let statusBadge;
          if (i.returnedAt) {
            statusBadge = `<span class="status returned">returned ${fmtDate(i.returnedAt)}</span>`;
          } else if (days < 0) {
            statusBadge = `<span class="status overdue">${-days}d overdue</span>`;
          } else if (days <= 2) {
            statusBadge = `<span class="status due-soon">due in ${days}d</span>`;
          } else {
            statusBadge = `<span class="status approved">${days}d left</span>`;
          }
          return `
            <tr>
              <td data-label="Book"><strong>${escapeHtml(i.bookTitle)}</strong><br><span class="muted small">${escapeHtml(i.bookAuthor)}</span></td>
              <td data-label="Borrower">${escapeHtml(i.borrowerName)}</td>
              <td class="mono" data-label="Phone">${escapeHtml(i.borrowerPhone)}</td>
              <td data-label="Issued">${fmtDate(i.issuedAt)}</td>
              <td data-label="Due">${fmtDate(i.dueDate)}</td>
              <td data-label="Status">${statusBadge}</td>
              <td class="actions" data-label="Action">
                ${i.returnedAt ? '<span class="muted">&mdash;</span>' : `<button class="btn ghost small return-btn" data-id="${i.id}">Mark returned</button>`}
              </td>
            </tr>
          `;
        }).join('')}
      </tbody>
    </table>
  `;
  issuedList.querySelectorAll('.return-btn').forEach(b => b.addEventListener('click', () => markReturned(b.dataset.id)));
}

async function markReturned(id) {
  const res = await fetch(`/api/issued/${id}/return`, { method: 'POST' });
  const data = await res.json();
  if (!res.ok) { showToast(data.error || 'Could not mark returned', 'error'); return; }
  showToast('Book marked as returned.', 'ok');
  loadIssued(); loadStats();
}

async function loadCatalogue() {
  const res = await fetch('/api/books');
  const books = await res.json();
  if (!books.length) { catalogueList.innerHTML = '<p class="empty">Catalogue is empty.</p>'; return; }
  catalogueList.innerHTML = `
    <table class="data-table">
      <thead><tr><th>Cover</th><th>ID</th><th>Book name</th><th>Author</th><th>Category</th><th>Book No.</th><th>Available</th><th>Total</th><th>Action</th></tr></thead>
      <tbody>
        ${books.map(b => `
          <tr>
            <td data-label="Cover">${b.imageUrl ? `<img class="cover-thumb" src="${escapeHtml(b.imageUrl)}" alt="${escapeHtml(b.title)}" />` : '<span class="cover-thumb no-cover">No cover</span>'}</td>
            <td class="mono" data-label="ID">${b.id}</td>
            <td data-label="Book name">${escapeHtml(b.title)}</td>
            <td data-label="Author">${escapeHtml(b.author)}</td>
            <td data-label="Category">${escapeHtml(b.category)}</td>
            <td class="mono" data-label="Book No.">${escapeHtml(b.isbn || '')}</td>
            <td data-label="Available">${b.availableCopies}</td>
            <td data-label="Total">${b.totalCopies}</td>
            <td class="actions" data-label="Action">
              <button class="btn danger small remove-book-btn" data-id="${b.id}" data-title="${escapeHtml(b.title)}">Remove</button>
            </td>
          </tr>
        `).join('')}
      </tbody>
    </table>
  `;
  catalogueList.querySelectorAll('.remove-book-btn').forEach(btn => {
    btn.addEventListener('click', () => removeBook(btn.dataset.id, btn.dataset.title));
  });
}

async function removeBook(id, title) {
  if (!confirm(`Remove "${title}" from the catalogue? This cannot be undone.`)) return;
  const res = await fetch(`/api/books/${id}`, { method: 'DELETE' });
  const data = await res.json();
  if (!res.ok) { showToast(data.error || 'Could not remove book', 'error'); return; }
  showToast(`Removed "${data.title}"`, 'ok');
  loadCatalogue();
  loadStats();
}

issuedSearch.addEventListener('input', () => loadIssued());
activeOnly.addEventListener('change', () => loadIssued());
refreshPending.addEventListener('click', () => { loadPending(); loadStats(); });
if (refreshRequests) refreshRequests.addEventListener('click', () => { loadRequests(); loadStats(); });

const coverInputEl = document.getElementById('coverInput');
const coverPreviewEl = document.getElementById('coverPreview');
if (coverInputEl && coverPreviewEl) {
  coverInputEl.addEventListener('change', () => {
    const file = coverInputEl.files && coverInputEl.files[0];
    if (!file) { coverPreviewEl.classList.add('hidden'); coverPreviewEl.src = ''; return; }
    coverPreviewEl.src = URL.createObjectURL(file);
    coverPreviewEl.classList.remove('hidden');
  });
}

addBookForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const fd = new FormData(addBookForm);
  const submitBtn = addBookForm.querySelector('button[type="submit"]');
  submitBtn.disabled = true;
  addMessage.textContent = 'Uploading…';
  addMessage.className = 'form-message';
  try {
    const res = await fetch('/api/books', { method: 'POST', body: fd });
    const data = await res.json();
    if (!res.ok) {
      addMessage.textContent = data.error || 'Could not add book';
      addMessage.className = 'form-message error';
      return;
    }
    addMessage.textContent = `Added "${data.title}" (${data.id}) with ${data.totalCopies} copies.`;
    addMessage.className = 'form-message ok';
    addBookForm.reset();
    if (coverPreviewEl) { coverPreviewEl.src = ''; coverPreviewEl.classList.add('hidden'); }
    loadStats();
    showToast('Book added to catalogue', 'ok');
  } finally {
    submitBtn.disabled = false;
  }
});

verifyExistingToken().then(ok => {
  if (ok) {
    loadStats();
    loadPending();
  }
});
setInterval(() => { if (getToken()) loadStats(); }, 15000);
