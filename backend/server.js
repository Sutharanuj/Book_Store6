require('dotenv').config();
const express = require('express');
const path = require('path');
const multer = require('multer');
const { pool, init } = require('./db');
const { uploadCover, deleteCover, configured: storageReady } = require('./storage');
const bcrypt = require('bcryptjs');
const {
  signSession, requireLibrarian,
  getLibrarianByEmail, updateLibrarianPassword
} = require('./auth');

const LIBRARIAN_EMAIL = (process.env.LIBRARIAN_EMAIL || 'librarian@library.local').toLowerCase();

const app = express();
const PORT = process.env.PORT || 3000;

const ONE_WEEK_MS = 7 * 24 * 60 * 60 * 1000;

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (!file.mimetype || !file.mimetype.startsWith('image/')) {
      return cb(new Error('Only image files are allowed'));
    }
    cb(null, true);
  }
});

app.use(express.json());
app.use(express.static(path.join(__dirname, '..', 'frontend')));

function generateId(prefix) {
  return prefix + Date.now().toString(36) + Math.random().toString(36).slice(2, 6).toUpperCase();
}

function validateBorrowerDetails(name, phone) {
  const cleanName = (name || '').trim();
  if (cleanName.length < 3) return 'Name must be at least 3 characters.';
  const cleanPhone = (phone || '').replace(/\D/g, '');
  if (cleanPhone.length !== 10) return 'Phone number must be exactly 10 digits.';
  return null;
}

/* ---------- AUTH (librarian only) ---------- */

app.post('/api/auth/login', async (req, res) => {
  try {
    const { password } = req.body || {};
    if (!password) return res.status(400).json({ error: 'Password required' });
    const librarian = await getLibrarianByEmail(LIBRARIAN_EMAIL);
    if (!librarian) return res.status(500).json({ error: 'Librarian account not set up' });
    const ok = await bcrypt.compare(password, librarian.passwordHash);
    if (!ok) return res.status(401).json({ error: 'Incorrect password' });
    const token = signSession(librarian.id, librarian.email);
    res.json({ token, email: librarian.email });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Login failed' });
  }
});

app.get('/api/auth/me', requireLibrarian, (req, res) => {
  res.json({ email: req.librarian.email });
});

app.post('/api/auth/change-pin', requireLibrarian, async (req, res) => {
  try {
    const { currentPin, newPin } = req.body || {};
    if (!currentPin || !newPin) return res.status(400).json({ error: 'Current and new PIN required' });
    if (!/^\d{4}$/.test(newPin)) return res.status(400).json({ error: 'New PIN must be exactly 4 digits' });
    if (currentPin === newPin) return res.status(400).json({ error: 'New PIN must be different from current' });

    const librarian = await getLibrarianByEmail(LIBRARIAN_EMAIL);
    if (!librarian) return res.status(404).json({ error: 'Librarian not found' });
    const ok = await bcrypt.compare(currentPin, librarian.passwordHash);
    if (!ok) return res.status(400).json({ error: 'Current PIN is incorrect' });

    await updateLibrarianPassword(LIBRARIAN_EMAIL, newPin);
    res.json({ ok: true });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Could not change PIN' });
  }
});

const BOOK_COLS = `id, title, author, category, isbn,
  total_copies AS "totalCopies",
  available_copies AS "availableCopies",
  image_url AS "imageUrl",
  image_path AS "imagePath"`;

const APP_COLS = `id, book_id AS "bookId", book_title AS "bookTitle", book_author AS "bookAuthor",
  user_name AS "userName", user_phone AS "userPhone", user_email AS "userEmail",
  applied_at AS "appliedAt", status,
  approved_at AS "approvedAt", rejected_at AS "rejectedAt",
  returned_at AS "returnedAt", due_date AS "dueDate"`;

const ISSUED_COLS = `id, application_id AS "applicationId", book_id AS "bookId",
  book_title AS "bookTitle", book_author AS "bookAuthor",
  borrower_name AS "borrowerName", borrower_phone AS "borrowerPhone", borrower_email AS "borrowerEmail",
  issued_at AS "issuedAt", due_date AS "dueDate", returned_at AS "returnedAt"`;

/* ---------- BOOKS ---------- */

app.get('/api/books', async (req, res) => {
  try {
    const q = (req.query.q || '').trim();
    if (q) {
      const like = `%${q}%`;
      const { rows } = await pool.query(
        `SELECT ${BOOK_COLS} FROM books
         WHERE title ILIKE $1 OR author ILIKE $1 OR category ILIKE $1 OR isbn ILIKE $1
         ORDER BY title`,
        [like]
      );
      return res.json(rows);
    }
    const { rows } = await pool.query(`SELECT ${BOOK_COLS} FROM books ORDER BY title`);
    res.json(rows);
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Database error' });
  }
});

app.post('/api/books', requireLibrarian, upload.single('cover'), async (req, res) => {
  try {
    const { title, author, category, isbn, totalCopies } = req.body;
    if (!title || !author) return res.status(400).json({ error: 'Title and author are required' });
    const copies = Math.max(1, parseInt(totalCopies) || 1);
    const id = generateId('B');

    let imageUrl = null;
    let imagePath = null;
    if (req.file) {
      try {
        const result = await uploadCover(id, req.file);
        imageUrl = result.imageUrl;
        imagePath = result.imagePath;
      } catch (uploadErr) {
        return res.status(500).json({ error: 'Image upload failed: ' + uploadErr.message });
      }
    }

    const { rows } = await pool.query(
      `INSERT INTO books (id, title, author, category, isbn, total_copies, available_copies, image_url, image_path)
       VALUES ($1, $2, $3, $4, $5, $6, $6, $7, $8)
       RETURNING ${BOOK_COLS}`,
      [id, title.trim(), author.trim(), (category || 'General').trim(), (isbn || '').trim(), copies, imageUrl, imagePath]
    );
    res.json(rows[0]);
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Database error' });
  }
});

app.delete('/api/books/:id', requireLibrarian, async (req, res) => {
  const client = await pool.connect();
  try {
    const { id } = req.params;
    const { rows: bookRows } = await client.query('SELECT id, title, image_path AS "imagePath" FROM books WHERE id = $1', [id]);
    if (!bookRows.length) return res.status(404).json({ error: 'Book not found' });
    const book = bookRows[0];

    const { rows: activeLoans } = await client.query(
      `SELECT borrower_name AS "borrowerName", due_date AS "dueDate"
       FROM issued WHERE book_id = $1 AND returned_at IS NULL LIMIT 1`,
      [id]
    );
    if (activeLoans.length) {
      const a = activeLoans[0];
      return res.status(400).json({
        error: `Cannot remove "${book.title}" — ${a.borrowerName} still has a copy out (due ${a.dueDate.toISOString().slice(0, 10)}). Mark it returned first.`
      });
    }

    const { rows: pendingApps } = await client.query(
      `SELECT 1 FROM applications WHERE book_id = $1 AND status = 'pending' LIMIT 1`,
      [id]
    );
    if (pendingApps.length) {
      return res.status(400).json({
        error: `Cannot remove "${book.title}" — there are pending applications. Approve or reject them first.`
      });
    }

    await client.query('DELETE FROM books WHERE id = $1', [id]);
    if (book.imagePath) {
      deleteCover(book.imagePath).catch(() => {});
    }
    res.json({ removed: book.id, title: book.title });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Database error' });
  } finally {
    client.release();
  }
});

/* ---------- APPLICATIONS ---------- */

app.post('/api/applications', async (req, res) => {
  try {
    const { bookId, userName, userPhone, userEmail } = req.body;
    if (!bookId || !userName || !userPhone) {
      return res.status(400).json({ error: 'Book, name, and phone number are required' });
    }
    const validationError = validateBorrowerDetails(userName, userPhone);
    if (validationError) return res.status(400).json({ error: validationError });
    const cleanPhone = String(userPhone).replace(/\D/g, '');
    const { rows: bookRows } = await pool.query(
      `SELECT id, title, author, available_copies AS "availableCopies" FROM books WHERE id = $1`,
      [bookId]
    );
    if (!bookRows.length) return res.status(404).json({ error: 'Book not found' });
    if (bookRows[0].availableCopies <= 0) return res.status(400).json({ error: 'No copies currently available' });

    const id = generateId('A');
    const { rows } = await pool.query(
      `INSERT INTO applications
         (id, book_id, book_title, book_author, user_name, user_phone, user_email, status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'pending')
       RETURNING ${APP_COLS}`,
      [id, bookRows[0].id, bookRows[0].title, bookRows[0].author,
       userName.trim(), cleanPhone, (userEmail || '').trim()]
    );
    res.json(rows[0]);
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Database error' });
  }
});

app.get('/api/applications', requireLibrarian, async (req, res) => {
  try {
    const { status } = req.query;
    const sql = status
      ? `SELECT ${APP_COLS} FROM applications WHERE status = $1 ORDER BY applied_at DESC`
      : `SELECT ${APP_COLS} FROM applications ORDER BY applied_at DESC`;
    const { rows } = status ? await pool.query(sql, [status]) : await pool.query(sql);
    res.json(rows);
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Database error' });
  }
});

app.get('/api/applications/lookup', async (req, res) => {
  try {
    const phone = (req.query.phone || '').trim();
    if (!phone) return res.json([]);
    const { rows } = await pool.query(
      `SELECT ${APP_COLS} FROM applications WHERE user_phone = $1 ORDER BY applied_at DESC`,
      [phone]
    );
    res.json(rows);
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Database error' });
  }
});

app.post('/api/applications/:id/approve', requireLibrarian, async (req, res) => {
  const client = await pool.connect();
  try {
    const { id } = req.params;
    await client.query('BEGIN');

    const { rows: appRows } = await client.query(
      `SELECT id, book_id AS "bookId", status, user_name AS "userName",
              user_phone AS "userPhone", user_email AS "userEmail"
       FROM applications WHERE id = $1 FOR UPDATE`,
      [id]
    );
    if (!appRows.length) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'Application not found' }); }
    const application = appRows[0];
    if (application.status !== 'pending') {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'Application already processed' });
    }

    const { rows: bookRows } = await client.query(
      `SELECT id, title, author, available_copies AS "availableCopies"
       FROM books WHERE id = $1 FOR UPDATE`,
      [application.bookId]
    );
    if (!bookRows.length) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'Book no longer exists' }); }
    const book = bookRows[0];
    if (book.availableCopies <= 0) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'No copies available' });
    }

    const now = new Date();
    const dueDate = new Date(now.getTime() + ONE_WEEK_MS);

    await client.query(
      `UPDATE books SET available_copies = available_copies - 1 WHERE id = $1`,
      [book.id]
    );

    const { rows: updated } = await client.query(
      `UPDATE applications
       SET status = 'approved', approved_at = $1, due_date = $2
       WHERE id = $3
       RETURNING ${APP_COLS}`,
      [now, dueDate, id]
    );

    await client.query(
      `INSERT INTO issued
         (id, application_id, book_id, book_title, book_author,
          borrower_name, borrower_phone, borrower_email, issued_at, due_date)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [generateId('I'), application.id, book.id, book.title, book.author,
       application.userName, application.userPhone, application.userEmail, now, dueDate]
    );

    await client.query('COMMIT');
    res.json(updated[0]);
  } catch (e) {
    await client.query('ROLLBACK');
    console.error(e);
    res.status(500).json({ error: 'Database error' });
  } finally {
    client.release();
  }
});

app.post('/api/applications/:id/reject', requireLibrarian, async (req, res) => {
  try {
    const { id } = req.params;
    const { rows } = await pool.query(
      `UPDATE applications
       SET status = 'rejected', rejected_at = NOW()
       WHERE id = $1 AND status = 'pending'
       RETURNING ${APP_COLS}`,
      [id]
    );
    if (!rows.length) return res.status(400).json({ error: 'Application not found or already processed' });
    res.json(rows[0]);
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Database error' });
  }
});

/* ---------- ISSUED ---------- */

app.get('/api/issued', requireLibrarian, async (req, res) => {
  try {
    const q = (req.query.q || '').trim();
    const onlyActive = req.query.active === 'true';
    const conditions = [];
    const params = [];
    if (onlyActive) conditions.push('returned_at IS NULL');
    if (q) {
      params.push(`%${q}%`);
      const i = params.length;
      conditions.push(`(borrower_name ILIKE $${i} OR borrower_phone ILIKE $${i} OR book_title ILIKE $${i} OR book_author ILIKE $${i})`);
    }
    const where = conditions.length ? 'WHERE ' + conditions.join(' AND ') : '';
    const { rows } = await pool.query(
      `SELECT ${ISSUED_COLS} FROM issued ${where} ORDER BY issued_at DESC`,
      params
    );
    res.json(rows);
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Database error' });
  }
});

app.post('/api/issued/:id/return', requireLibrarian, async (req, res) => {
  const client = await pool.connect();
  try {
    const { id } = req.params;
    await client.query('BEGIN');

    const { rows } = await client.query(
      `SELECT id, application_id AS "applicationId", book_id AS "bookId", returned_at AS "returnedAt"
       FROM issued WHERE id = $1 FOR UPDATE`,
      [id]
    );
    if (!rows.length) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'Record not found' }); }
    const record = rows[0];
    if (record.returnedAt) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'Book already returned' });
    }

    const now = new Date();

    const { rows: updated } = await client.query(
      `UPDATE issued SET returned_at = $1 WHERE id = $2
       RETURNING ${ISSUED_COLS}`,
      [now, id]
    );

    await client.query(
      `UPDATE books
       SET available_copies = LEAST(total_copies, available_copies + 1)
       WHERE id = $1`,
      [record.bookId]
    );

    await client.query(
      `UPDATE applications SET status = 'returned', returned_at = $1 WHERE id = $2`,
      [now, record.applicationId]
    );

    await client.query('COMMIT');
    res.json(updated[0]);
  } catch (e) {
    await client.query('ROLLBACK');
    console.error(e);
    res.status(500).json({ error: 'Database error' });
  } finally {
    client.release();
  }
});

/* ---------- BOOK REQUESTS (member-suggested new titles) ---------- */

const REQ_COLS = `id, title, author, notes,
  user_name AS "userName", user_phone AS "userPhone", user_email AS "userEmail",
  requested_at AS "requestedAt", status, librarian_notes AS "librarianNotes",
  updated_at AS "updatedAt"`;

app.post('/api/book-requests', async (req, res) => {
  try {
    const { title, author, notes, userName, userPhone, userEmail } = req.body || {};
    if (!title || !userName || !userPhone) {
      return res.status(400).json({ error: 'Title, your name, and phone number are required' });
    }
    const validationError = validateBorrowerDetails(userName, userPhone);
    if (validationError) return res.status(400).json({ error: validationError });
    const cleanPhone = String(userPhone).replace(/\D/g, '');
    const id = generateId('R');
    const { rows } = await pool.query(
      `INSERT INTO book_requests (id, title, author, notes, user_name, user_phone, user_email, status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'pending')
       RETURNING ${REQ_COLS}`,
      [
        id,
        title.trim(),
        (author || '').trim() || null,
        (notes || '').trim() || null,
        userName.trim(),
        cleanPhone,
        (userEmail || '').trim() || null
      ]
    );
    res.json(rows[0]);
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Database error' });
  }
});

app.get('/api/book-requests/lookup', async (req, res) => {
  try {
    const phone = (req.query.phone || '').trim();
    if (!phone) return res.json([]);
    const { rows } = await pool.query(
      `SELECT ${REQ_COLS} FROM book_requests WHERE user_phone = $1 ORDER BY requested_at DESC`,
      [phone]
    );
    res.json(rows);
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Database error' });
  }
});

app.get('/api/book-requests', requireLibrarian, async (req, res) => {
  try {
    const { status } = req.query;
    const sql = status
      ? `SELECT ${REQ_COLS} FROM book_requests WHERE status = $1 ORDER BY requested_at DESC`
      : `SELECT ${REQ_COLS} FROM book_requests ORDER BY requested_at DESC`;
    const { rows } = status ? await pool.query(sql, [status]) : await pool.query(sql);
    res.json(rows);
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Database error' });
  }
});

app.patch('/api/book-requests/:id', requireLibrarian, async (req, res) => {
  try {
    const { id } = req.params;
    const { status, librarianNotes } = req.body || {};
    const validStatuses = ['pending', 'approved', 'rejected', 'fulfilled'];
    if (status && !validStatuses.includes(status)) {
      return res.status(400).json({ error: 'Invalid status' });
    }
    const { rows } = await pool.query(
      `UPDATE book_requests
       SET status = COALESCE($1, status),
           librarian_notes = COALESCE($2, librarian_notes),
           updated_at = NOW()
       WHERE id = $3
       RETURNING ${REQ_COLS}`,
      [status || null, (librarianNotes != null ? String(librarianNotes) : null), id]
    );
    if (!rows.length) return res.status(404).json({ error: 'Request not found' });
    res.json(rows[0]);
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Database error' });
  }
});

app.delete('/api/book-requests/:id', requireLibrarian, async (req, res) => {
  try {
    const { id } = req.params;
    const { rowCount } = await pool.query('DELETE FROM book_requests WHERE id = $1', [id]);
    if (!rowCount) return res.status(404).json({ error: 'Request not found' });
    res.json({ removed: id });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Database error' });
  }
});

/* ---------- STATS & EXPORT ---------- */

app.get('/api/stats', requireLibrarian, async (req, res) => {
  try {
    const { rows } = await pool.query(`
      SELECT
        (SELECT COALESCE(SUM(total_copies), 0)::int FROM books) AS "totalBooks",
        (SELECT COUNT(*)::int FROM books) AS "uniqueTitles",
        (SELECT COALESCE(SUM(available_copies), 0)::int FROM books) AS "availableNow",
        (SELECT COUNT(*)::int FROM applications WHERE status = 'pending') AS "pendingApplications",
        (SELECT COUNT(*)::int FROM book_requests WHERE status = 'pending') AS "pendingBookRequests",
        (SELECT COUNT(*)::int FROM issued WHERE returned_at IS NULL) AS "activeIssues",
        (SELECT COUNT(*)::int FROM issued WHERE returned_at IS NULL AND due_date < NOW()) AS "overdue"
    `);
    res.json(rows[0]);
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Database error' });
  }
});

app.get('/api/export/issued.csv', requireLibrarian, async (req, res) => {
  try {
    const { rows } = await pool.query(`SELECT ${ISSUED_COLS} FROM issued ORDER BY issued_at DESC`);
    const header = 'Record ID,Book Title,Author,Borrower Name,Phone,Email,Issued At,Due Date,Returned At\n';
    const csv = rows.map(i => [
      i.id,
      `"${(i.bookTitle || '').replace(/"/g, '""')}"`,
      `"${(i.bookAuthor || '').replace(/"/g, '""')}"`,
      `"${(i.borrowerName || '').replace(/"/g, '""')}"`,
      i.borrowerPhone || '',
      i.borrowerEmail || '',
      i.issuedAt ? i.issuedAt.toISOString() : '',
      i.dueDate ? i.dueDate.toISOString() : '',
      i.returnedAt ? i.returnedAt.toISOString() : ''
    ].join(',')).join('\n');
    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', 'attachment; filename="issued-books.csv"');
    res.send(header + csv);
  } catch (e) {
    console.error(e);
    res.status(500).send('Error generating CSV');
  }
});

/* ---------- BOOT ---------- */

init()
  .then(() => {
    app.listen(PORT, () => {
      console.log(`\n  Library Management System running`);
      console.log(`  Backed by Supabase Postgres`);
      console.log(`  Open: http://localhost:${PORT}\n`);
    });
  })
  .catch(err => {
    console.error('\n  Failed to initialize database:');
    console.error('  ' + err.message);
    console.error('\n  Check that:');
    console.error('    1. You set DATABASE_URL in backend/.env with your real Supabase password');
    console.error('    2. Your Supabase project is reachable\n');
    process.exit(1);
  });
