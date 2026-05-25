# City Library — Management System

A small library management web app with two interfaces: one for members and one for the librarian. Members search the catalogue and apply for books online; the librarian approves applications, tracks issued books, and manages the inventory.

## Features

**Member interface**
- Search the catalogue by title, author, category, or ISBN
- See live availability (copies remaining)
- Apply for a book with name, phone, and optional email
- Look up your own applications by phone number

**Librarian interface**
- Dashboard with live stats (titles, total copies, pending, on-loan, overdue)
- Approve or reject pending applications (auto-assigns a due date one week out)
- Search issued books by borrower name, phone, book title, or author
- Mark books as returned
- Add new books to the catalogue
- Remove books (blocked if currently on loan or with pending applications)
- Export issued-book records as CSV

## Tech stack

- **Backend:** Node.js + Express
- **Frontend:** Plain HTML / CSS / JavaScript (no framework)
- **Storage:** JSON files on disk — no database required

## Project structure

```
Book store/
├── README.md
├── backend/
│   ├── server.js              # Express server + API routes
│   ├── package.json
│   ├── package-lock.json
│   ├── node_modules/          # (after npm install)
│   └── data/                  # JSON storage
│       ├── books.json
│       ├── applications.json
│       └── issued.json
└── frontend/
    ├── index.html             # Landing page
    ├── user.html              # Member interface
    ├── librarian.html         # Librarian interface
    ├── css/
    │   └── styles.css
    └── js/
        ├── user.js
        └── librarian.js
```

## Getting started

You need Node.js 18+ installed.

```powershell
cd backend
npm install
npm start
```

Then open http://localhost:3000 in your browser.

## API endpoints

| Method | Path | Purpose |
|---|---|---|
| GET    | `/api/books` | List all books (optional `?q=search`) |
| POST   | `/api/books` | Add a book |
| DELETE | `/api/books/:id` | Remove a book |
| POST   | `/api/applications` | Member submits a book request |
| GET    | `/api/applications` | List applications (optional `?status=pending`) |
| GET    | `/api/applications/lookup?phone=...` | Member looks up their own applications |
| POST   | `/api/applications/:id/approve` | Librarian approves (issues the book, sets due date) |
| POST   | `/api/applications/:id/reject`  | Librarian rejects |
| GET    | `/api/issued` | Issued/returned records (optional `?q=...&active=true`) |
| POST   | `/api/issued/:id/return` | Mark a book returned |
| GET    | `/api/stats` | Dashboard counters |
| GET    | `/api/export/issued.csv` | CSV download of all issued records |

## Data files

The three JSON files in `backend/data/` are the entire database. They are created and seeded on first run if missing. You can back them up by copying the folder.

| File | Contents |
|---|---|
| `books.json` | The catalogue. Each entry tracks total and currently-available copies. |
| `applications.json` | Every member request. Status moves `pending → approved/rejected → returned`. |
| `issued.json` | One record per loan, with borrower details, issue date, due date (`issuedAt + 7 days`), and return date. |

## Notes

- Due dates are calculated server-side as exactly 7 days from the moment of approval.
- The librarian interface has no login on purpose — the app is built for trusted local use. Add auth before exposing it publicly.
- JSON-file storage works comfortably up to a few thousand records. Beyond that, switch to SQLite or Postgres.
