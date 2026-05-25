const bookGrid = document.getElementById('bookGrid');
const noResults = document.getElementById('noResults');
const searchInput = document.getElementById('searchInput');
const searchBtn = document.getElementById('searchBtn');
const clearBtn = document.getElementById('clearBtn');
const modal = document.getElementById('applyModal');
const modalBookInfo = document.getElementById('modalBookInfo');
const applyForm = document.getElementById('applyForm');
const cancelApply = document.getElementById('cancelApply');
const modalClose = document.getElementById('modalClose');
const formMessage = document.getElementById('formMessage');
const lookupBtn = document.getElementById('lookupBtn');
const lookupPhone = document.getElementById('lookupPhone');
const myApplications = document.getElementById('myApplications');
const myRequests = document.getElementById('myRequests');
const toast = document.getElementById('toast');

const requestModal = document.getElementById('requestModal');
const requestForm = document.getElementById('requestForm');
const cancelRequest = document.getElementById('cancelRequest');
const requestModalClose = document.getElementById('requestModalClose');
const requestFormMessage = document.getElementById('requestFormMessage');

const myRequestsModal = document.getElementById('myRequestsModal');
const myRequestsClose = document.getElementById('myRequestsClose');

const menuBtn = document.getElementById('menuBtn');
const menuDropdown = document.getElementById('menuDropdown');
const menuMyRequests = document.getElementById('menuMyRequests');
const menuNewBook = document.getElementById('menuNewBook');

function toggleMenu(force) {
  const open = force != null ? force : menuDropdown.classList.contains('hidden');
  menuDropdown.classList.toggle('hidden', !open);
  menuBtn.classList.toggle('active', open);
  menuBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
}
menuBtn.addEventListener('click', (e) => { e.stopPropagation(); toggleMenu(); });
document.addEventListener('click', (e) => {
  if (!menuDropdown.contains(e.target) && e.target !== menuBtn) toggleMenu(false);
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') toggleMenu(false); });

menuMyRequests.addEventListener('click', () => { toggleMenu(false); openMyRequestsModal(); });
menuNewBook.addEventListener('click', () => { toggleMenu(false); openRequestModal(); });

function openMyRequestsModal() {
  myRequestsModal.classList.remove('hidden');
  setTimeout(() => { const i = document.getElementById('lookupPhone'); if (i) i.focus(); }, 50);
}
function closeMyRequestsModal() { myRequestsModal.classList.add('hidden'); }
myRequestsClose.addEventListener('click', closeMyRequestsModal);
myRequestsModal.addEventListener('click', (e) => { if (e.target === myRequestsModal) closeMyRequestsModal(); });

let selectedBookId = null;
let toastTimer = null;

function showToast(message, kind) {
  toast.textContent = message;
  toast.className = 'toast ' + (kind || 'info');
  toast.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.add('hidden'), 3200);
}

function fmtDate(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  return d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

function bookCard(book) {
  const available = book.availableCopies > 0;
  const cover = book.imageUrl
    ? `<img class="book-cover" src="${escapeAttr(book.imageUrl)}" alt="Cover of ${escapeAttr(book.title)}" loading="lazy" />`
    : `<div class="book-cover placeholder"><span>${escapeHtml(book.title.charAt(0).toUpperCase())}</span></div>`;
  return `
    <article class="book-card ${available ? '' : 'out'}">
      ${cover}
      <div class="book-card-body">
        <h3>${escapeHtml(book.title)}</h3>
        <p class="book-author">by ${escapeHtml(book.author)}</p>
        <button class="btn primary apply-btn" data-id="${book.id}" data-title="${escapeAttr(book.title)}" data-author="${escapeAttr(book.author)}" ${available ? '' : 'disabled'}>
          ${available ? 'Borrow' : 'Unavailable'}
        </button>
      </div>
    </article>
  `;
}

function escapeHtml(str) {
  return String(str).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}
function escapeAttr(str) { return escapeHtml(str); }

function validateBorrowerDetails(name, phone) {
  const cleanName = (name || '').trim();
  if (cleanName.length < 3) return 'Name must be at least 3 characters.';
  const cleanPhone = (phone || '').replace(/\D/g, '');
  if (cleanPhone.length !== 10) return 'Phone number must be exactly 10 digits.';
  return null;
}

async function loadBooks(query) {
  const url = query ? `/api/books?q=${encodeURIComponent(query)}` : '/api/books';
  const res = await fetch(url);
  const books = await res.json();
  if (!books.length) {
    bookGrid.innerHTML = '';
    noResults.classList.remove('hidden');
    return;
  }
  noResults.classList.add('hidden');
  bookGrid.innerHTML = books.map(bookCard).join('');
  document.querySelectorAll('.apply-btn').forEach(btn => {
    btn.addEventListener('click', () => openApplyModal(btn.dataset.id, btn.dataset.title, btn.dataset.author));
  });
}

function openApplyModal(id, title, author) {
  selectedBookId = id;
  modalBookInfo.textContent = `${title} — ${author}`;
  applyForm.reset();
  formMessage.textContent = '';
  formMessage.className = 'form-message';
  modal.classList.remove('hidden');
}

function closeModal() {
  modal.classList.add('hidden');
  selectedBookId = null;
}

applyForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!selectedBookId) return;
  const fd = new FormData(applyForm);
  const validationError = validateBorrowerDetails(fd.get('userName'), fd.get('userPhone'));
  if (validationError) {
    formMessage.textContent = validationError;
    formMessage.className = 'form-message error';
    return;
  }
  const payload = {
    bookId: selectedBookId,
    userName: fd.get('userName'),
    userPhone: (fd.get('userPhone') || '').replace(/\D/g, ''),
    userEmail: fd.get('userEmail')
  };
  try {
    const res = await fetch('/api/applications', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const data = await res.json();
    if (!res.ok) {
      formMessage.textContent = data.error || 'Could not submit application.';
      formMessage.className = 'form-message error';
      return;
    }
    formMessage.textContent = `Application submitted! Reference: ${data.id}. The librarian will review it shortly.`;
    formMessage.className = 'form-message ok';
    showToast('Application submitted successfully', 'ok');
    setTimeout(() => { closeModal(); loadBooks(searchInput.value.trim()); }, 1400);
  } catch (err) {
    formMessage.textContent = 'Network error. Try again.';
    formMessage.className = 'form-message error';
  }
});

cancelApply.addEventListener('click', closeModal);
modalClose.addEventListener('click', closeModal);
modal.addEventListener('click', (e) => { if (e.target === modal) closeModal(); });

searchInput.addEventListener('input', () => loadBooks(searchInput.value.trim()));
searchBtn.addEventListener('click', () => loadBooks(searchInput.value.trim()));
searchInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') loadBooks(searchInput.value.trim()); });
clearBtn.addEventListener('click', () => { searchInput.value = ''; loadBooks(); });

lookupBtn.addEventListener('click', async () => {
  const phone = lookupPhone.value.trim();
  if (!phone) {
    myApplications.innerHTML = '<p class="empty">Enter a phone number first.</p>';
    myRequests.innerHTML = '';
    return;
  }
  const [appsRes, reqsRes] = await Promise.all([
    fetch(`/api/applications/lookup?phone=${encodeURIComponent(phone)}`),
    fetch(`/api/book-requests/lookup?phone=${encodeURIComponent(phone)}`)
  ]);
  const apps = await appsRes.json();
  const reqs = await reqsRes.json();

  if (!apps.length) {
    myApplications.innerHTML = '<p class="empty">No book applications found for that number.</p>';
  } else {
    myApplications.innerHTML = `
      <h3 class="lookup-heading">Book Applications</h3>
      <table class="data-table">
        <thead><tr><th>Book</th><th>Applied</th><th>Status</th><th>Due Date</th></tr></thead>
        <tbody>
          ${apps.map(a => `
            <tr>
              <td data-label="Book"><strong>${escapeHtml(a.bookTitle)}</strong><br><span class="muted small">${escapeHtml(a.bookAuthor || '')}</span></td>
              <td data-label="Applied">${fmtDate(a.appliedAt)}</td>
              <td data-label="Status"><span class="status ${a.status}">${a.status}</span></td>
              <td data-label="Due Date">${a.dueDate ? fmtDate(a.dueDate) : '&mdash;'}</td>
            </tr>
          `).join('')}
        </tbody>
      </table>
    `;
  }

  if (!reqs.length) {
    myRequests.innerHTML = '<p class="empty">No new-book requests for that number.</p>';
  } else {
    myRequests.innerHTML = `
      <h3 class="lookup-heading">New-Book Requests</h3>
      <table class="data-table">
        <thead><tr><th>Requested Book</th><th>Requested</th><th>Status</th></tr></thead>
        <tbody>
          ${reqs.map(r => `
            <tr>
              <td data-label="Requested Book"><strong>${escapeHtml(r.title)}</strong>${r.author ? `<br><span class="muted small">by ${escapeHtml(r.author)}</span>` : ''}</td>
              <td data-label="Requested">${fmtDate(r.requestedAt)}</td>
              <td data-label="Status"><span class="status ${r.status}">${r.status}</span></td>
            </tr>
          `).join('')}
        </tbody>
      </table>
    `;
  }
});
lookupPhone.addEventListener('keydown', (e) => { if (e.key === 'Enter') lookupBtn.click(); });

/* ---------- Request a new book ---------- */
function openRequestModal() {
  requestForm.reset();
  requestFormMessage.textContent = '';
  requestFormMessage.className = 'form-message';
  requestModal.classList.remove('hidden');
}
function closeRequestModal() { requestModal.classList.add('hidden'); }

cancelRequest.addEventListener('click', closeRequestModal);
requestModalClose.addEventListener('click', closeRequestModal);
requestModal.addEventListener('click', (e) => { if (e.target === requestModal) closeRequestModal(); });

requestForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const fd = new FormData(requestForm);
  const validationError = validateBorrowerDetails(fd.get('userName'), fd.get('userPhone'));
  if (validationError) {
    requestFormMessage.textContent = validationError;
    requestFormMessage.className = 'form-message error';
    return;
  }
  const payload = {
    title: fd.get('title'),
    author: fd.get('author'),
    notes: fd.get('notes'),
    userName: fd.get('userName'),
    userPhone: (fd.get('userPhone') || '').replace(/\D/g, ''),
    userEmail: fd.get('userEmail')
  };
  try {
    const res = await fetch('/api/book-requests', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const data = await res.json();
    if (!res.ok) {
      requestFormMessage.textContent = data.error || 'Could not submit request.';
      requestFormMessage.className = 'form-message error';
      return;
    }
    requestFormMessage.textContent = `Request submitted! Reference: ${data.id}.`;
    requestFormMessage.className = 'form-message ok';
    showToast('Request sent to the librarian', 'ok');
    setTimeout(closeRequestModal, 1500);
  } catch {
    requestFormMessage.textContent = 'Network error. Try again.';
    requestFormMessage.className = 'form-message error';
  }
});

loadBooks();
