const { Pool } = require('pg');
const bcrypt = require('bcryptjs');

if (!process.env.DATABASE_URL) {
  console.error('\n  Missing DATABASE_URL in environment.');
  console.error('  Put it in backend/.env (see .env.example).\n');
  process.exit(1);
}

if (process.env.DATABASE_URL.includes('[YOUR-PASSWORD]')) {
  console.error('\n  DATABASE_URL still contains the placeholder [YOUR-PASSWORD].');
  console.error('  Open backend/.env and replace [YOUR-PASSWORD] with your real Supabase database password.\n');
  process.exit(1);
}

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: { rejectUnauthorized: false }
});

const SEED_BOOKS = [
  { id: 'B001', title: 'The Great Gatsby', author: 'F. Scott Fitzgerald', category: 'Fiction', isbn: '9780743273565', copies: 3 },
  { id: 'B002', title: 'To Kill a Mockingbird', author: 'Harper Lee', category: 'Fiction', isbn: '9780061120084', copies: 2 },
  { id: 'B003', title: '1984', author: 'George Orwell', category: 'Dystopian', isbn: '9780451524935', copies: 4 },
  { id: 'B004', title: 'Clean Code', author: 'Robert C. Martin', category: 'Programming', isbn: '9780132350884', copies: 5 },
  { id: 'B005', title: 'The Pragmatic Programmer', author: 'Andrew Hunt', category: 'Programming', isbn: '9780201616224', copies: 3 },
  { id: 'B006', title: 'Sapiens', author: 'Yuval Noah Harari', category: 'History', isbn: '9780062316097', copies: 2 },
  { id: 'B007', title: 'Atomic Habits', author: 'James Clear', category: 'Self-Help', isbn: '9780735211292', copies: 4 },
  { id: 'B008', title: 'The Alchemist', author: 'Paulo Coelho', category: 'Fiction', isbn: '9780062315007', copies: 3 },
  { id: 'B009', title: 'Introduction to Algorithms', author: 'Thomas H. Cormen', category: 'Programming', isbn: '9780262033848', copies: 2 },
  { id: 'B010', title: 'Pride and Prejudice', author: 'Jane Austen', category: 'Fiction', isbn: '9780141439518', copies: 2 }
];

async function init() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS books (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      author TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'General',
      isbn TEXT DEFAULT '',
      total_copies INTEGER NOT NULL,
      available_copies INTEGER NOT NULL,
      image_url TEXT,
      image_path TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  await pool.query(`ALTER TABLE books ADD COLUMN IF NOT EXISTS image_url TEXT;`);
  await pool.query(`ALTER TABLE books ADD COLUMN IF NOT EXISTS image_path TEXT;`);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS applications (
      id TEXT PRIMARY KEY,
      book_id TEXT NOT NULL,
      book_title TEXT NOT NULL,
      book_author TEXT,
      user_name TEXT NOT NULL,
      user_phone TEXT NOT NULL,
      user_email TEXT,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      status TEXT NOT NULL DEFAULT 'pending',
      approved_at TIMESTAMPTZ,
      rejected_at TIMESTAMPTZ,
      returned_at TIMESTAMPTZ,
      due_date TIMESTAMPTZ
    );
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS issued (
      id TEXT PRIMARY KEY,
      application_id TEXT NOT NULL,
      book_id TEXT NOT NULL,
      book_title TEXT NOT NULL,
      book_author TEXT,
      borrower_name TEXT NOT NULL,
      borrower_phone TEXT NOT NULL,
      borrower_email TEXT,
      issued_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      due_date TIMESTAMPTZ NOT NULL,
      returned_at TIMESTAMPTZ
    );
  `);

  await pool.query('CREATE INDEX IF NOT EXISTS idx_applications_status ON applications(status);');
  await pool.query('CREATE INDEX IF NOT EXISTS idx_applications_phone ON applications(user_phone);');
  await pool.query('CREATE INDEX IF NOT EXISTS idx_issued_returned ON issued(returned_at);');
  await pool.query('CREATE INDEX IF NOT EXISTS idx_issued_phone ON issued(borrower_phone);');

  await pool.query(`
    CREATE TABLE IF NOT EXISTS librarians (
      id SERIAL PRIMARY KEY,
      email TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS password_resets (
      id SERIAL PRIMARY KEY,
      email TEXT NOT NULL,
      otp_hash TEXT NOT NULL,
      reset_token_hash TEXT,
      expires_at TIMESTAMPTZ NOT NULL,
      verified_at TIMESTAMPTZ,
      consumed_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  await pool.query('CREATE INDEX IF NOT EXISTS idx_password_resets_email ON password_resets(email);');

  await pool.query(`
    CREATE TABLE IF NOT EXISTS book_requests (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      author TEXT,
      notes TEXT,
      user_name TEXT NOT NULL,
      user_phone TEXT NOT NULL,
      user_email TEXT,
      requested_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      status TEXT NOT NULL DEFAULT 'pending',
      librarian_notes TEXT,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);
  await pool.query('CREATE INDEX IF NOT EXISTS idx_book_requests_status ON book_requests(status);');
  await pool.query('CREATE INDEX IF NOT EXISTS idx_book_requests_phone ON book_requests(user_phone);');

  const librarianEmail = (process.env.LIBRARIAN_EMAIL || 'librarian@library.local').toLowerCase();
  const { rows: libRows } = await pool.query(
    'SELECT id, password_hash AS "passwordHash" FROM librarians WHERE email = $1',
    [librarianEmail]
  );
  if (libRows.length === 0) {
    const { rows: legacyRows } = await pool.query(
      'SELECT id, password_hash AS "passwordHash" FROM librarians ORDER BY id ASC LIMIT 1'
    );
    if (legacyRows.length) {
      await pool.query(
        'UPDATE librarians SET email = $1, updated_at = NOW() WHERE id = $2',
        [librarianEmail, legacyRows[0].id]
      );
      console.log(`  Migrated existing librarian identifier to ${librarianEmail}. PIN unchanged.`);
      if (await bcrypt.compare('1234', legacyRows[0].passwordHash)) {
        const hash = await bcrypt.hash('2029', 10);
        await pool.query('UPDATE librarians SET password_hash = $1, updated_at = NOW() WHERE id = $2', [hash, legacyRows[0].id]);
        console.log('  Migrated default PIN from 1234 to 2029.');
      }
    } else {
      const hash = await bcrypt.hash('2029', 10);
      await pool.query(
        'INSERT INTO librarians (email, password_hash) VALUES ($1, $2)',
        [librarianEmail, hash]
      );
      console.log(`  Created default librarian ${librarianEmail} (PIN: 2029). Change it after first login.`);
    }
  } else if (await bcrypt.compare('1234', libRows[0].passwordHash)) {
    const hash = await bcrypt.hash('2029', 10);
    await pool.query(
      'UPDATE librarians SET password_hash = $1, updated_at = NOW() WHERE id = $2',
      [hash, libRows[0].id]
    );
    console.log('  Migrated default PIN from 1234 to 2029.');
  }

  const { rows } = await pool.query('SELECT COUNT(*)::int AS n FROM books');
  if (rows[0].n === 0) {
    for (const b of SEED_BOOKS) {
      await pool.query(
        `INSERT INTO books (id, title, author, category, isbn, total_copies, available_copies)
         VALUES ($1, $2, $3, $4, $5, $6, $6)`,
        [b.id, b.title, b.author, b.category, b.isbn, b.copies]
      );
    }
    console.log(`  Seeded ${SEED_BOOKS.length} books into Postgres.`);
  }
}

module.exports = { pool, init };
