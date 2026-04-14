import express from 'express';
import Database from 'better-sqlite3';
import ExcelJS from 'exceljs';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { exec, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const app = express();
const port = Number(process.env.PORT) || 3000;

const dataDir = process.env.APP_DATA_DIR
    ? path.resolve(process.env.APP_DATA_DIR)
    : path.join(__dirname, 'data');
const dbPath = path.join(dataDir, 'library.sqlite');

fs.mkdirSync(dataDir, { recursive: true });

const db = new Database(dbPath);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');
db.pragma('synchronous = NORMAL');

db.exec(`
    CREATE TABLE IF NOT EXISTS books (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        author TEXT NOT NULL,
        isbn TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('available', 'borrowed')),
        copy_number INTEGER NOT NULL,
        created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS students (
        id TEXT PRIMARY KEY,
        number TEXT NOT NULL,
        school_type TEXT NOT NULL DEFAULT 'AMP',
        name TEXT NOT NULL,
        class TEXT NOT NULL,
        created_at TEXT NOT NULL,
        UNIQUE(number, school_type)
    );

    CREATE TABLE IF NOT EXISTS lendings (
        id TEXT PRIMARY KEY,
        student_id TEXT NOT NULL,
        book_id TEXT NOT NULL,
        lend_date TEXT NOT NULL,
        due_date TEXT NOT NULL,
        return_date TEXT,
        status TEXT NOT NULL CHECK (status IN ('borrowed', 'returned')),
        created_at TEXT NOT NULL,
        FOREIGN KEY(student_id) REFERENCES students(id) ON DELETE RESTRICT,
        FOREIGN KEY(book_id) REFERENCES books(id) ON DELETE RESTRICT
    );

    CREATE TABLE IF NOT EXISTS isbn_cache (
        isbn TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        author TEXT NOT NULL,
        source TEXT NOT NULL,
        fetched_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_books_isbn ON books(isbn);
    CREATE INDEX IF NOT EXISTS idx_books_title ON books(title);
    CREATE INDEX IF NOT EXISTS idx_students_number ON students(number);
    CREATE INDEX IF NOT EXISTS idx_students_name ON students(name);
    CREATE INDEX IF NOT EXISTS idx_lendings_status ON lendings(status);
    CREATE INDEX IF NOT EXISTS idx_lendings_due_date ON lendings(due_date);
    CREATE INDEX IF NOT EXISTS idx_lendings_student_id ON lendings(student_id);
    CREATE INDEX IF NOT EXISTS idx_lendings_book_id ON lendings(book_id);
`);

function ensureStudentSchema() {
    const columns = db.prepare(`PRAGMA table_info(students)`).all();
    const hasSchoolType = columns.some((column) => column.name === 'school_type');
    if (hasSchoolType) {
        return;
    }

    db.exec(`
        PRAGMA foreign_keys = OFF;
        BEGIN TRANSACTION;

        CREATE TABLE students_new (
            id TEXT PRIMARY KEY,
            number TEXT NOT NULL,
            school_type TEXT NOT NULL DEFAULT 'AMP',
            name TEXT NOT NULL,
            class TEXT NOT NULL,
            created_at TEXT NOT NULL,
            UNIQUE(number, school_type)
        );

        INSERT INTO students_new (id, number, school_type, name, class, created_at)
        SELECT id, number, 'AMP', name, class, created_at
        FROM students;

        DROP TABLE students;
        ALTER TABLE students_new RENAME TO students;

        CREATE INDEX idx_students_number ON students(number);
        CREATE INDEX idx_students_school_type ON students(school_type);
        CREATE INDEX idx_students_name ON students(name);

        COMMIT;
        PRAGMA foreign_keys = ON;
    `);
}

ensureStudentSchema();
db.exec(`CREATE INDEX IF NOT EXISTS idx_students_school_type ON students(school_type);`);

app.use(express.json({ limit: '10mb' }));
app.use(express.static(__dirname));

function makeId(prefix) {
    return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function nowIso() {
    return new Date().toISOString();
}

function normalizeText(value, fieldName, max = 255) {
    const text = String(value ?? '').trim();
    if (!text) {
        throw new Error(`${fieldName} zorunludur.`);
    }
    return text.slice(0, max);
}

function normalizeOptionalText(value, fallback = '') {
    const text = String(value ?? '').trim();
    return text || fallback;
}

function normalizePositiveInteger(value, fieldName, min = 1, max = 100) {
    const parsed = Number.parseInt(String(value ?? ''), 10);
    if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
        throw new Error(`${fieldName} ${min}-${max} arasında olmalıdır.`);
    }
    return parsed;
}

function decodeHtmlEntities(value) {
    return String(value ?? '')
        .replace(/&amp;/g, '&')
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .replace(/&uuml;/gi, 'ü')
        .replace(/&ouml;/gi, 'ö')
        .replace(/&ccedil;/gi, 'ç')
        .replace(/&nbsp;/gi, ' ')
        .replace(/&rsquo;/gi, "'")
        .replace(/&ldquo;/gi, '"')
        .replace(/&rdquo;/gi, '"')
        .replace(/&#(\d+);/g, (_match, code) => String.fromCharCode(Number(code)));
}

function sanitizeBookText(value, fallback = 'Bilinmiyor') {
    const text = decodeHtmlEntities(String(value ?? ''))
        .normalize('NFC')
        .replace(/\s+/g, ' ')
        .trim();
    return text || fallback;
}

function createBookLookupResult(title, author, isbn, source) {
    return {
        title: sanitizeBookText(title),
        author: sanitizeBookText(author),
        isbn: sanitizeBookText(isbn, ''),
        source
    };
}

function scoreLookupResult(result) {
    const turkishMatches = `${result.title} ${result.author}`.match(/[çğıöşüÇĞİÖŞÜ]/g);
    return (turkishMatches ? turkishMatches.length : 0) * 5 + result.title.length;
}

async function fetchJsonFromUrl(url) {
    const response = await fetch(url, {
        headers: {
            'User-Agent': 'OkulKutuphaneSistemi/1.0',
            Accept: 'application/json,text/plain,*/*'
        },
        signal: AbortSignal.timeout(8000)
    });

    if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
    }

    return response.json();
}

async function fetchTextFromUrl(url) {
    const response = await fetch(url, {
        headers: {
            'User-Agent': 'OkulKutuphaneSistemi/1.0',
            Accept: 'text/html,application/xhtml+xml'
        },
        signal: AbortSignal.timeout(8000)
    });

    if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
    }

    return response.text();
}

async function lookupFromGoogleBooks(isbn) {
    const data = await fetchJsonFromUrl(`https://www.googleapis.com/books/v1/volumes?q=isbn:${encodeURIComponent(isbn)}`);
    const book = data?.items?.[0]?.volumeInfo;
    if (!book) {
        return null;
    }

    return createBookLookupResult(
        book.title,
        Array.isArray(book.authors) ? book.authors.join(', ') : 'Bilinmiyor',
        isbn,
        'google-books'
    );
}

async function lookupFromOpenLibrary(isbn) {
    const data = await fetchJsonFromUrl(`https://openlibrary.org/api/books?bibkeys=ISBN:${encodeURIComponent(isbn)}&format=json&jscmd=data`);
    const book = data?.[`ISBN:${isbn}`];
    if (!book) {
        return null;
    }

    return createBookLookupResult(
        book.title,
        Array.isArray(book.authors) ? book.authors.map((author) => author.name).join(', ') : 'Bilinmiyor',
        isbn,
        'open-library'
    );
}

function extractMetaContent(html, key) {
    const escapedKey = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const patterns = [
        new RegExp(`<meta[^>]+property=["']${escapedKey}["'][^>]+content=["']([^"']+)["']`, 'i'),
        new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]+property=["']${escapedKey}["']`, 'i'),
        new RegExp(`<meta[^>]+name=["']${escapedKey}["'][^>]+content=["']([^"']+)["']`, 'i'),
        new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]+name=["']${escapedKey}["']`, 'i')
    ];

    for (const pattern of patterns) {
        const match = html.match(pattern);
        if (match?.[1]) {
            return decodeHtmlEntities(match[1]);
        }
    }

    return '';
}

function extractJsonLdBook(html) {
    const matches = html.matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi);
    for (const match of matches) {
        try {
            const parsed = JSON.parse(match[1].trim());
            const items = Array.isArray(parsed) ? parsed : [parsed];
            for (const item of items) {
                const type = Array.isArray(item?.['@type']) ? item['@type'].join(',') : item?.['@type'];
                if (!type || !/Book|Product/i.test(String(type))) {
                    continue;
                }
                const author = Array.isArray(item.author)
                    ? item.author.map((entry) => entry?.name || entry).filter(Boolean).join(', ')
                    : item.author?.name || item.author || '';
                const title = item.name || item.headline || '';
                if (title) {
                    return {
                        title,
                        author
                    };
                }
            }
        } catch (_error) {}
    }
    return null;
}

function normalizeSearchUrl(url) {
    try {
        const parsed = new URL(url);
        return parsed.toString();
    } catch (_error) {
        return '';
    }
}

function extractResultUrlsFromDuckDuckGo(html) {
    const urls = [];
    const matches = html.matchAll(/uddg=([^&"]+)/g);
    for (const match of matches) {
        const decoded = normalizeSearchUrl(decodeURIComponent(match[1]));
        if (decoded && !urls.includes(decoded)) {
            urls.push(decoded);
        }
    }
    return urls.slice(0, 5);
}

async function lookupFromStoreFallback(isbn) {
    const searchUrl = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(`${isbn} kitap`)}`;
    const searchHtml = await fetchTextFromUrl(searchUrl);
    const candidateUrls = extractResultUrlsFromDuckDuckGo(searchHtml);

    const allowedDomains = ['nobelkitap.com', 'kitapsec.com', 'pazarama.com', 'bkmkitap.com'];
    const candidates = [];

    for (const url of candidateUrls) {
        if (!allowedDomains.some((domain) => url.includes(domain))) {
            continue;
        }

        try {
            const html = await fetchTextFromUrl(url);
            const jsonLd = extractJsonLdBook(html);
            const ogTitle = extractMetaContent(html, 'og:title');
            const title = jsonLd?.title || ogTitle;
            const author = jsonLd?.author || extractMetaContent(html, 'author') || extractMetaContent(html, 'og:description');

            if (title) {
                candidates.push(createBookLookupResult(title, author, isbn, new URL(url).hostname));
            }
        } catch (_error) {}
    }

    if (!candidates.length) {
        return null;
    }

    return candidates.sort((a, b) => scoreLookupResult(b) - scoreLookupResult(a))[0];
}

async function lookupBookByIsbn(isbn) {
    const normalizedIsbn = normalizeText(isbn, 'ISBN', 64);
    const cached = db.prepare(`
        SELECT isbn, title, author, source
        FROM isbn_cache
        WHERE isbn = ?
        LIMIT 1
    `).get(normalizedIsbn);

    if (cached) {
        return {
            ...cached,
            source: `${cached.source} (cache)`
        };
    }

    const lookupSteps = [
        lookupFromGoogleBooks,
        lookupFromOpenLibrary,
        lookupFromStoreFallback
    ];
    const results = [];

    for (const step of lookupSteps) {
        try {
            const result = await step(normalizedIsbn);
            if (result?.title) {
                results.push(result);
            }
        } catch (_error) {}
    }

    if (!results.length) {
        return null;
    }

    const best = results.sort((a, b) => scoreLookupResult(b) - scoreLookupResult(a))[0];
    db.prepare(`
        INSERT INTO isbn_cache (isbn, title, author, source, fetched_at)
        VALUES (@isbn, @title, @author, @source, @fetched_at)
        ON CONFLICT(isbn) DO UPDATE SET
            title = excluded.title,
            author = excluded.author,
            source = excluded.source,
            fetched_at = excluded.fetched_at
    `).run({
        isbn: best.isbn,
        title: best.title,
        author: best.author,
        source: best.source,
        fetched_at: nowIso()
    });

    return best;
}

function validateBookPayload(payload) {
    return {
        title: normalizeText(payload.title, 'Kitap adı'),
        author: normalizeText(payload.author, 'Yazar'),
        isbn: normalizeText(payload.isbn, 'ISBN', 64)
    };
}

function validateStudentPayload(payload) {
    const schoolType = normalizeOptionalText(payload.schoolType ?? payload.school_type, 'AMP').toUpperCase();
    if (!['AMP', 'ATP'].includes(schoolType)) {
        throw new Error('Okul türü AMP veya ATP olmalıdır.');
    }

    return {
        number: normalizeText(payload.number, 'Öğrenci numarası', 64),
        schoolType,
        name: normalizeText(payload.name, 'Öğrenci adı', 255),
        class: normalizeText(payload.class, 'Sınıf', 64)
    };
}

function normalizeImportLine(value) {
    return String(value ?? '')
        .replace(/\u00a0/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

function extractClassFromImportText(text) {
    const normalized = normalizeImportLine(text);
    const match = normalized.match(/(\d+)\.(?:\s*Sınıf|\s*Akademik Destek\s*\([^)]*\))?\s*\/\s*([A-ZÇĞİÖŞÜ])\s*Şubesi/i);
    if (match) {
        return `${match[1]}-${match[2].toUpperCase()}`;
    }
    return null;
}

function extractSchoolTypeFromImportText(text) {
    const normalized = normalizeImportLine(text);
    const match = normalized.match(/\b(AMP|ATP)\b/i);
    return match ? match[1].toUpperCase() : 'AMP';
}

function parseStudentsFromReportText(text) {
    const pages = String(text ?? '')
        .replace(/\r/g, '')
        .split('\f')
        .map((page) => page.trim())
        .filter(Boolean);

    const students = [];

    for (const page of pages) {
        const className = extractClassFromImportText(page);
        if (!className) {
            continue;
        }
        const schoolType = extractSchoolTypeFromImportText(page);

        const lines = page
            .split('\n')
            .map((line) => normalizeImportLine(line))
            .filter(Boolean);

        const headerIndex = lines.findIndex((line) => line.includes('S.No') && line.includes('Öğrenci No'));
        if (headerIndex === -1) {
            continue;
        }

        const textBuffer = [];

        for (const line of lines.slice(headerIndex + 1)) {
            if (
                line.startsWith('Kız Öğrenci Sayısı')
                || line.startsWith('Erkek Öğrenci Sayısı')
                || line.startsWith('Toplam Öğrenci Sayısı')
            ) {
                break;
            }

            if (
                line.startsWith('Sınıf Öğretmeni:')
                || line.startsWith('Sınıf Müdür Yrd:')
                || line.startsWith('Sınıf Başkan')
                || line === 'Cinsiyeti'
                || line === 'Soyadı'
                || line === 'Adı'
                || line === 'Öğrenci No'
                || line === 'S.No'
                || line === 'Pansiyon Durum'
                || /^\d{2}\/\d{2}\/\d{4}$/.test(line)
                || /^\d{2}:\d{2}:\d{2}$/.test(line)
                || /^OOG\d+/i.test(line)
            ) {
                continue;
            }

            const rowMatch = line.match(/^(\d+)\s+(\d+)\b/);
            if (rowMatch) {
                const surname = textBuffer.shift();
                const firstName = textBuffer.shift();
                textBuffer.length = 0;

                if (surname && firstName) {
                    students.push({
                        number: rowMatch[2],
                        name: `${firstName} ${surname}`,
                        schoolType,
                        class: className
                    });
                }
                continue;
            }

            if (/^(Erkek|Kız|Yatılı)$/i.test(line)) {
                continue;
            }

            textBuffer.push(line);
            if (textBuffer.length > 2) {
                textBuffer.shift();
            }
        }
    }

    if (!students.length) {
        throw new Error('Dosyadan öğrenci bilgisi ayıklanamadı.');
    }

    return students;
}

function parseStudentsFromImportedFile(fileName, contentBase64) {
    const extension = path.extname(String(fileName ?? '')).toLowerCase();
    const buffer = Buffer.from(String(contentBase64 ?? ''), 'base64');

    if (!buffer.length) {
        throw new Error('Yüklü dosya okunamadı.');
    }

    if (extension === '.rtf' || extension === '.doc') {
        const tempPath = path.join(os.tmpdir(), `student_import_${Date.now()}${extension}`);
        fs.writeFileSync(tempPath, buffer);
        try {
            const text = execFileSync('textutil', ['-convert', 'txt', '-stdout', tempPath], {
                encoding: 'utf8',
                maxBuffer: 20 * 1024 * 1024
            });
            return parseStudentsFromReportText(text);
        } finally {
            fs.rmSync(tempPath, { force: true });
        }
    }

    throw new Error('Bu içe aktarma için en güvenilir format DOC veya RTF dosyasıdır.');
}

function getSearchTerm(value) {
    return `%${String(value ?? '').trim().toLowerCase()}%`;
}

function listBooks(search = '') {
    if (search.trim()) {
        return db.prepare(`
            SELECT id, title, author, isbn, status, copy_number AS copyNumber
            FROM books
            WHERE lower(title) LIKE ?
               OR lower(author) LIKE ?
               OR lower(isbn) LIKE ?
               OR CAST(copy_number AS TEXT) LIKE ?
            ORDER BY title COLLATE NOCASE ASC, copy_number ASC
        `).all(getSearchTerm(search), getSearchTerm(search), getSearchTerm(search), getSearchTerm(search));
    }

    return db.prepare(`
        SELECT id, title, author, isbn, status, copy_number AS copyNumber
        FROM books
        ORDER BY title COLLATE NOCASE ASC, copy_number ASC
    `).all();
}

function listStudents(search = '') {
    if (search.trim()) {
        return db.prepare(`
            SELECT id, number, school_type AS schoolType, name, class
            FROM students
            WHERE lower(name) LIKE ?
               OR lower(number) LIKE ?
               OR lower(class) LIKE ?
               OR lower(school_type) LIKE ?
            ORDER BY name COLLATE NOCASE ASC
        `).all(getSearchTerm(search), getSearchTerm(search), getSearchTerm(search), getSearchTerm(search));
    }

    return db.prepare(`
        SELECT id, number, school_type AS schoolType, name, class
        FROM students
        ORDER BY name COLLATE NOCASE ASC
    `).all();
}

function listLendings(search = '') {
    const baseQuery = `
        SELECT
            l.id,
            l.student_id AS studentId,
            l.book_id AS bookId,
            l.lend_date AS lendDate,
            l.due_date AS dueDate,
            l.return_date AS returnDate,
            l.status,
            s.name AS studentName,
            s.number AS studentNumber,
            s.school_type AS studentSchoolType,
            s.class AS studentClass,
            b.title AS bookTitle,
            b.author AS bookAuthor,
            b.isbn AS bookIsbn,
            b.copy_number AS copyNumber
        FROM lendings l
        JOIN students s ON s.id = l.student_id
        JOIN books b ON b.id = l.book_id
    `;

    const orderBy = `
        ORDER BY
            CASE
                WHEN l.status = 'borrowed' AND datetime(l.due_date) < datetime('now') THEN 0
                WHEN l.status = 'borrowed' THEN 1
                ELSE 2
            END,
            datetime(l.due_date) ASC,
            datetime(l.created_at) DESC
    `;

    if (search.trim()) {
        return db.prepare(`
            ${baseQuery}
            WHERE lower(s.name) LIKE ?
               OR lower(s.number) LIKE ?
               OR lower(s.class) LIKE ?
               OR lower(b.title) LIKE ?
               OR lower(l.status) LIKE ?
            ${orderBy}
        `).all(
            getSearchTerm(search),
            getSearchTerm(search),
            getSearchTerm(search),
            getSearchTerm(search),
            getSearchTerm(search)
        );
    }

    return db.prepare(`${baseQuery} ${orderBy}`).all();
}

function getLendingPriority(lending, now = new Date()) {
    if (lending.status !== 'borrowed') {
        return 'returned';
    }

    const dueDate = new Date(lending.dueDate);
    const diffDays = Math.ceil((dueDate.getTime() - now.getTime()) / (1000 * 60 * 60 * 24));

    if (diffDays < 0) {
        return 'critical';
    }
    if (diffDays === 0) {
        return 'high';
    }
    if (diffDays <= 3) {
        return 'medium';
    }
    return 'normal';
}

function buildAlertsSummary() {
    const lendings = listLendings('');
    const now = new Date();
    const borrowed = lendings.filter((lending) => lending.status === 'borrowed');
    const overdue = borrowed.filter((lending) => new Date(lending.dueDate) < now);
    const dueToday = borrowed.filter((lending) => {
        const dueDate = new Date(lending.dueDate);
        return dueDate >= now && dueDate.toDateString() === now.toDateString();
    });
    const dueSoon = borrowed.filter((lending) => {
        const priority = getLendingPriority(lending, now);
        return priority === 'medium';
    });

    return {
        counts: {
            borrowed: borrowed.length,
            overdue: overdue.length,
            dueToday: dueToday.length,
            dueSoon: dueSoon.length
        },
        urgent: lendings
            .filter((lending) => ['critical', 'high', 'medium'].includes(getLendingPriority(lending, now)))
            .slice(0, 8)
            .map((lending) => ({
                id: lending.id,
                studentName: lending.studentName,
                studentNumber: lending.studentNumber,
                bookTitle: lending.bookTitle,
                bookIsbn: lending.bookIsbn,
                dueDate: lending.dueDate,
                priority: getLendingPriority(lending, now)
            }))
    };
}

function normalizeDateText(value, fieldName) {
    const text = normalizeText(value, fieldName, 64);
    const date = new Date(text);
    if (Number.isNaN(date.getTime())) {
        throw new Error(`${fieldName} geçersiz.`);
    }
    return date.toISOString();
}

function parseBackupPayload(backup) {
    if (!backup?.data) {
        throw new Error('Geçersiz yedek dosyası.');
    }

    const books = Array.isArray(backup.data.books) ? backup.data.books : [];
    const students = Array.isArray(backup.data.students) ? backup.data.students : [];
    const lendings = Array.isArray(backup.data.lendings) ? backup.data.lendings : [];

    const normalizedBooks = books.map((book) => {
        const payload = validateBookPayload(book);
        return {
            id: normalizeText(book.id, 'Kitap kimliği', 128),
            ...payload,
            status: book.status === 'borrowed' ? 'borrowed' : 'available',
            copy_number: normalizePositiveInteger(book.copyNumber ?? book.copy_number ?? 1, 'Kopya numarası', 1, 100000),
            created_at: normalizeOptionalText(book.createdAt ?? book.created_at, nowIso())
        };
    });

    const normalizedStudents = students.map((student) => ({
        id: normalizeText(student.id, 'Öğrenci kimliği', 128),
        ...validateStudentPayload(student),
        created_at: normalizeOptionalText(student.createdAt ?? student.created_at, nowIso())
    }));

    const studentIds = new Set(normalizedStudents.map((student) => student.id));
    const bookIds = new Set(normalizedBooks.map((book) => book.id));

    const normalizedLendings = lendings.map((lending) => {
        const id = normalizeText(lending.id, 'Ödünç kimliği', 255);
        const studentId = normalizeText(lending.studentId ?? lending.student_id, 'Öğrenci kimliği', 128);
        const bookId = normalizeText(lending.bookId ?? lending.book_id, 'Kitap kimliği', 128);
        if (!studentIds.has(studentId) || !bookIds.has(bookId)) {
            throw new Error('Yedek dosyasında ilişkisiz ödünç kaydı bulundu.');
        }

        return {
            id,
            student_id: studentId,
            book_id: bookId,
            lend_date: normalizeDateText(lending.lendDate ?? lending.lend_date, 'Ödünç tarihi'),
            due_date: normalizeDateText(lending.dueDate ?? lending.due_date, 'İade tarihi'),
            return_date: (lending.returnDate ?? lending.return_date)
                ? normalizeDateText(lending.returnDate ?? lending.return_date, 'Dönüş tarihi')
                : null,
            status: lending.status === 'returned' ? 'returned' : 'borrowed',
            created_at: normalizeOptionalText(lending.createdAt ?? lending.created_at, nowIso())
        };
    });

    return {
        version: normalizeOptionalText(backup.version, '2.0'),
        date: normalizeOptionalText(backup.date, nowIso()),
        books: normalizedBooks,
        students: normalizedStudents,
        lendings: normalizedLendings
    };
}

function buildBackupPreview(backup) {
    const parsed = parseBackupPayload(backup);
    const duplicateBookIds = [];
    const duplicateStudentIds = [];
    const duplicateLendingIds = [];

    for (const book of parsed.books) {
        if (db.prepare(`SELECT 1 FROM books WHERE id = ? LIMIT 1`).get(book.id)) {
            duplicateBookIds.push(book.id);
        }
    }

    for (const student of parsed.students) {
        if (db.prepare(`SELECT 1 FROM students WHERE id = ? LIMIT 1`).get(student.id)) {
            duplicateStudentIds.push(student.id);
        }
    }

    for (const lending of parsed.lendings) {
        if (db.prepare(`SELECT 1 FROM lendings WHERE id = ? LIMIT 1`).get(lending.id)) {
            duplicateLendingIds.push(lending.id);
        }
    }

    return {
        version: parsed.version,
        date: parsed.date,
        counts: {
            books: parsed.books.length,
            students: parsed.students.length,
            lendings: parsed.lendings.length
        },
        conflicts: {
            books: duplicateBookIds,
            students: duplicateStudentIds,
            lendings: duplicateLendingIds
        },
        warnings: [
            duplicateBookIds.length ? 'Bazı kitap kimlikleri mevcut verilerle çakışıyor.' : null,
            duplicateStudentIds.length ? 'Bazı öğrenci kimlikleri mevcut verilerle çakışıyor.' : null,
            duplicateLendingIds.length ? 'Bazı ödünç kimlikleri mevcut verilerle çakışıyor.' : null
        ].filter(Boolean)
    };
}

function formatMonthKey(isoDate) {
    const date = new Date(isoDate);
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}

function buildAdvancedReports() {
    const lendings = listLendings('');
    const students = listStudents('');
    const books = listBooks('');
    const bookMeta = new Map(books.map((book) => [book.id, book]));
    const studentMeta = new Map(students.map((student) => [student.id, student]));

    const topBooksMap = new Map();
    const classUsageMap = new Map();
    const monthlyMap = new Map();

    lendings.forEach((lending) => {
        const topBook = topBooksMap.get(lending.bookId) || {
            title: lending.bookTitle,
            author: lending.bookAuthor,
            isbn: lending.bookIsbn,
            lendCount: 0,
            activeCount: 0,
            returnedCount: 0
        };
        topBook.lendCount += 1;
        if (lending.status === 'borrowed') {
            topBook.activeCount += 1;
        } else {
            topBook.returnedCount += 1;
        }
        topBooksMap.set(lending.bookId, topBook);

        const className = lending.studentClass || studentMeta.get(lending.studentId)?.class || 'Bilinmiyor';
        const classUsage = classUsageMap.get(className) || {
            className,
            lendCount: 0,
            uniqueStudents: new Set(),
            activeCount: 0
        };
        classUsage.lendCount += 1;
        classUsage.uniqueStudents.add(lending.studentId);
        if (lending.status === 'borrowed') {
            classUsage.activeCount += 1;
        }
        classUsageMap.set(className, classUsage);

        const monthKey = formatMonthKey(lending.lendDate);
        const month = monthlyMap.get(monthKey) || {
            month: monthKey,
            lendCount: 0,
            returnCount: 0,
            activeCount: 0
        };
        month.lendCount += 1;
        if (lending.status === 'returned') {
            month.returnCount += 1;
        } else {
            month.activeCount += 1;
        }
        monthlyMap.set(monthKey, month);
    });

    const topBooks = Array.from(topBooksMap.values())
        .sort((a, b) => b.lendCount - a.lendCount || a.title.localeCompare(b.title, 'tr'))
        .slice(0, 10);

    const classUsage = Array.from(classUsageMap.values())
        .map((item) => ({
            className: item.className,
            lendCount: item.lendCount,
            studentCount: item.uniqueStudents.size,
            activeCount: item.activeCount
        }))
        .sort((a, b) => b.lendCount - a.lendCount || a.className.localeCompare(b.className, 'tr'));

    const monthlyCirculation = Array.from(monthlyMap.values())
        .sort((a, b) => a.month.localeCompare(b.month, 'tr'));

    return {
        topBooks,
        classUsage,
        monthlyCirculation,
        totals: {
            bookTitles: new Set(Array.from(bookMeta.values()).map((book) => book.isbn)).size,
            students: students.length,
            lendings: lendings.length
        }
    };
}

function createCsvBuffer(rows) {
    const headers = rows.length ? Object.keys(rows[0]) : [];
    const escapeCsv = (value) => `"${String(value ?? '').replaceAll('"', '""')}"`;
    const lines = [
        headers.map(escapeCsv).join(','),
        ...rows.map((row) => headers.map((header) => escapeCsv(row[header])).join(','))
    ];
    return Buffer.from(`\uFEFF${lines.join('\n')}`, 'utf8');
}

function sendWorkbook(res, filename, sheetName, rows, next) {
    createWorkbookBuffer(sheetName, rows)
        .then((buffer) => {
            res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
            res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
            res.send(buffer);
        })
        .catch(next);
}

function sendCsv(res, filename, rows) {
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(createCsvBuffer(rows));
}

async function createWorkbookBuffer(sheetName, rows) {
    const workbook = new ExcelJS.Workbook();
    const worksheet = workbook.addWorksheet(sheetName);
    const headers = rows.length > 0 ? Object.keys(rows[0]) : [];

    if (headers.length > 0) {
        worksheet.columns = headers.map((header) => ({
            header,
            key: header,
            width: Math.max(header.length + 4, 18)
        }));
        rows.forEach((row) => worksheet.addRow(row));
    }

    worksheet.getRow(1).font = { bold: true };
    return workbook.xlsx.writeBuffer();
}

const createBooks = db.transaction((payload) => {
    const { title, author, isbn } = validateBookPayload(payload);
    const copyCount = normalizePositiveInteger(payload.copyCount, 'Kopya sayısı');
    const maxCopy = db.prepare(`SELECT COALESCE(MAX(copy_number), 0) AS maxCopy FROM books WHERE isbn = ?`).get(isbn).maxCopy;
    const insert = db.prepare(`
        INSERT INTO books (id, title, author, isbn, status, copy_number, created_at)
        VALUES (@id, @title, @author, @isbn, 'available', @copy_number, @created_at)
    `);

    const inserted = [];
    for (let offset = 1; offset <= copyCount; offset += 1) {
        const copyNumber = maxCopy + offset;
        const record = {
            id: `${isbn}-${copyNumber}`,
            title,
            author,
            isbn,
            copy_number: copyNumber,
            created_at: nowIso()
        };
        insert.run(record);
        inserted.push({
            id: record.id,
            title,
            author,
            isbn,
            status: 'available',
            copyNumber
        });
    }

    return inserted;
});

const createStudent = db.transaction((payload) => {
    const student = validateStudentPayload(payload);
    const record = {
        id: makeId('student'),
        ...student,
        created_at: nowIso()
    };
    db.prepare(`
        INSERT INTO students (id, number, school_type, name, class, created_at)
        VALUES (@id, @number, @schoolType, @name, @class, @created_at)
    `).run(record);
    return record;
});

const updateBook = db.transaction((id, payload) => {
    const existing = db.prepare(`SELECT * FROM books WHERE id = ?`).get(id);
    if (!existing) {
        throw new Error('Kitap bulunamadı.');
    }

    const { title, author } = {
        title: normalizeText(payload.title, 'Kitap adı'),
        author: normalizeText(payload.author, 'Yazar')
    };
    const requestedCopyCount = normalizePositiveInteger(payload.copyCount, 'Kopya sayısı', 1, 1000);
    const copies = db.prepare(`
        SELECT id, copy_number AS copyNumber, status
        FROM books
        WHERE isbn = ?
        ORDER BY copy_number ASC
    `).all(existing.isbn);

    db.prepare(`
        UPDATE books
        SET title = ?, author = ?
        WHERE isbn = ?
    `).run(title, author, existing.isbn);

    if (requestedCopyCount === copies.length) {
        return;
    }

    if (requestedCopyCount > copies.length) {
        const insert = db.prepare(`
            INSERT INTO books (id, title, author, isbn, status, copy_number, created_at)
            VALUES (@id, @title, @author, @isbn, 'available', @copy_number, @created_at)
        `);
        for (let copyNumber = copies.length + 1; copyNumber <= requestedCopyCount; copyNumber += 1) {
            insert.run({
                id: `${existing.isbn}-${copyNumber}`,
                title,
                author,
                isbn: existing.isbn,
                copy_number: copyNumber,
                created_at: nowIso()
            });
        }
        return;
    }

    const removableCopies = copies
        .slice()
        .sort((a, b) => b.copyNumber - a.copyNumber)
        .filter((book) => {
            if (book.status !== 'available') {
                return false;
            }
            const hasHistory = db.prepare(`SELECT 1 FROM lendings WHERE book_id = ? LIMIT 1`).get(book.id);
            return !hasHistory;
        });

    const removeCount = copies.length - requestedCopyCount;
    if (removableCopies.length < removeCount) {
        throw new Error('Kopya sayısı bu kadar azaltılamaz. Ödünçte olan veya geçmişi bulunan kopyalar var.');
    }

    const deleteBook = db.prepare(`DELETE FROM books WHERE id = ?`);
    removableCopies.slice(0, removeCount).forEach((book) => {
        deleteBook.run(book.id);
    });
});

const updateStudent = db.transaction((id, payload) => {
    const existing = db.prepare(`SELECT * FROM students WHERE id = ?`).get(id);
    if (!existing) {
        throw new Error('Öğrenci bulunamadı.');
    }

    const student = validateStudentPayload(payload);
    db.prepare(`
        UPDATE students
        SET number = ?, school_type = ?, name = ?, class = ?
        WHERE id = ?
    `).run(student.number, student.schoolType, student.name, student.class, id);
});

const lendBookTransaction = db.transaction((studentId, bookId) => {
    const student = db.prepare(`SELECT id FROM students WHERE id = ?`).get(studentId);
    const book = db.prepare(`SELECT * FROM books WHERE id = ?`).get(bookId);

    if (!student) {
        throw new Error('Seçilen öğrenci bulunamadı.');
    }
    if (!book) {
        throw new Error('Seçilen kitap bulunamadı.');
    }
    if (book.status !== 'available') {
        throw new Error('Bu kitap şu anda ödünç verilemez.');
    }

    const lendDate = new Date();
    const dueDate = new Date(lendDate);
    dueDate.setDate(dueDate.getDate() + 15);

    db.prepare(`
        INSERT INTO lendings (id, student_id, book_id, lend_date, due_date, status, created_at)
        VALUES (?, ?, ?, ?, ?, 'borrowed', ?)
    `).run(
        `${bookId}-${studentId}-${lendDate.getTime()}`,
        studentId,
        bookId,
        lendDate.toISOString(),
        dueDate.toISOString(),
        nowIso()
    );

    db.prepare(`UPDATE books SET status = 'borrowed' WHERE id = ?`).run(bookId);
});

const returnBookTransaction = db.transaction((lendingId) => {
    const lending = db.prepare(`SELECT * FROM lendings WHERE id = ?`).get(lendingId);
    if (!lending) {
        throw new Error('Ödünç kaydı bulunamadı.');
    }
    if (lending.status === 'returned') {
        return;
    }

    db.prepare(`
        UPDATE lendings
        SET status = 'returned', return_date = ?
        WHERE id = ?
    `).run(nowIso(), lendingId);

    db.prepare(`
        UPDATE books
        SET status = 'available'
        WHERE id = ?
    `).run(lending.book_id);
});

const quickReturnTransaction = db.transaction((barcode) => {
    const normalizedBarcode = normalizeText(barcode, 'Barkod', 128);
    const exactMatch = db.prepare(`
        SELECT l.id, b.title, b.copy_number AS copyNumber, s.name AS studentName
        FROM lendings l
        JOIN books b ON b.id = l.book_id
        JOIN students s ON s.id = l.student_id
        WHERE l.status = 'borrowed'
          AND b.id = ?
        LIMIT 1
    `).get(normalizedBarcode);

    if (exactMatch) {
        returnBookTransaction(exactMatch.id);
        return exactMatch;
    }

    const isbnMatches = db.prepare(`
        SELECT l.id, b.title, b.copy_number AS copyNumber, s.name AS studentName
        FROM lendings l
        JOIN books b ON b.id = l.book_id
        JOIN students s ON s.id = l.student_id
        WHERE l.status = 'borrowed'
          AND b.isbn = ?
        ORDER BY datetime(l.due_date) ASC
    `).all(normalizedBarcode);

    if (isbnMatches.length === 0) {
        throw new Error('Bu barkoda ait aktif ödünç kaydı bulunamadı.');
    }

    if (isbnMatches.length > 1) {
        throw new Error('Bu ISBN ile birden fazla aktif kopya ödünçte. Kopya barkodu okutun.');
    }

    returnBookTransaction(isbnMatches[0].id);
    return isbnMatches[0];
});

const importStudentsTransaction = db.transaction((payload) => {
    let students = [];

    if (Array.isArray(payload)) {
        students = payload;
    } else if (payload?.type === 'students' && Array.isArray(payload?.data?.students)) {
        students = payload.data.students;
    } else {
        throw new Error('Geçersiz JSON dosya formatı.');
    }

    const normalizedStudents = students.map((student) => ({
        requestedId: normalizeOptionalText(student.id, ''),
        ...validateStudentPayload(student),
        created_at: nowIso()
    }));

    const results = {
        inserted: 0,
        updated: 0,
        skipped: 0,
        total: normalizedStudents.length
    };

    const seenNumbers = new Set();
    const insert = db.prepare(`
        INSERT INTO students (id, number, name, class, created_at)
        VALUES (@id, @number, @name, @class, @created_at)
    `);
    const update = db.prepare(`
        UPDATE students
        SET name = @name, class = @class, number = @number, school_type = @schoolType
        WHERE id = @id
    `);
    const findByNumber = db.prepare(`
        SELECT id, number, school_type AS schoolType, name, class
        FROM students
        WHERE number = ? AND school_type = ?
        LIMIT 1
    `);

    for (const student of normalizedStudents) {
        if (seenNumbers.has(student.number)) {
            results.skipped += 1;
            continue;
        }
        seenNumbers.add(student.number);

        const existing = findByNumber.get(student.number, student.schoolType);
        if (existing) {
            if (existing.name === student.name && existing.class === student.class && existing.schoolType === student.schoolType) {
                results.skipped += 1;
                continue;
            }

            update.run({
                id: existing.id,
                number: student.number,
                schoolType: student.schoolType,
                name: student.name,
                class: student.class
            });
            results.updated += 1;
            continue;
        }

        insert.run({
            id: student.requestedId || makeId('student'),
            number: student.number,
            schoolType: student.schoolType,
            name: student.name,
            class: student.class,
            created_at: student.created_at
        });
        results.inserted += 1;
    }

    return results;
});

const deleteAllStudentsTransaction = db.transaction(() => {
    const lendingCount = db.prepare(`SELECT COUNT(*) AS count FROM lendings`).get().count;
    const studentCount = db.prepare(`SELECT COUNT(*) AS count FROM students`).get().count;

    db.prepare(`DELETE FROM lendings`).run();
    db.prepare(`UPDATE books SET status = 'available'`).run();
    db.prepare(`DELETE FROM students`).run();

    return {
        studentsDeleted: studentCount,
        lendingsDeleted: lendingCount
    };
});

const restoreBackupTransaction = db.transaction((backup) => {
    const parsed = parseBackupPayload(backup);
    const normalizedBooks = parsed.books;
    const normalizedStudents = parsed.students;
    const normalizedLendings = parsed.lendings;

    db.prepare(`DELETE FROM lendings`).run();
    db.prepare(`DELETE FROM students`).run();
    db.prepare(`DELETE FROM books`).run();

    const insertBook = db.prepare(`
        INSERT INTO books (id, title, author, isbn, status, copy_number, created_at)
        VALUES (@id, @title, @author, @isbn, @status, @copy_number, @created_at)
    `);
    const insertStudent = db.prepare(`
        INSERT INTO students (id, number, name, class, created_at)
        VALUES (@id, @number, @name, @class, @created_at)
    `);
    const insertLending = db.prepare(`
        INSERT INTO lendings (id, student_id, book_id, lend_date, due_date, return_date, status, created_at)
        VALUES (@id, @student_id, @book_id, @lend_date, @due_date, @return_date, @status, @created_at)
    `);

    normalizedBooks.forEach((book) => insertBook.run(book));
    normalizedStudents.forEach((student) => insertStudent.run(student));
    normalizedLendings.forEach((lending) => insertLending.run(lending));
});

app.get('/api/health', (_req, res) => {
    const counts = {
        books: db.prepare(`SELECT COUNT(*) AS count FROM books`).get().count,
        students: db.prepare(`SELECT COUNT(*) AS count FROM students`).get().count,
        lendings: db.prepare(`SELECT COUNT(*) AS count FROM lendings`).get().count
    };
    res.json({ ok: true, counts, database: dbPath });
});

app.get('/api/books', (req, res) => {
    res.json(listBooks(String(req.query.search ?? '')));
});

app.get('/api/books/lookup', async (req, res, next) => {
    try {
        const isbn = normalizeText(req.query.isbn, 'ISBN', 64);
        const result = await lookupBookByIsbn(isbn);
        if (!result) {
            return res.status(404).json({ error: 'Kitap bilgisi bulunamadı.' });
        }

        return res.json(result);
    } catch (error) {
        return next(error);
    }
});

app.post('/api/books', (req, res, next) => {
    try {
        const inserted = createBooks(req.body ?? {});
        res.status(201).json(inserted);
    } catch (error) {
        next(error);
    }
});

app.put('/api/books/:id', (req, res, next) => {
    try {
        updateBook(req.params.id, req.body ?? {});
        res.json({ ok: true });
    } catch (error) {
        next(error);
    }
});

app.delete('/api/books/:id', (req, res, next) => {
    try {
        const activeLending = db.prepare(`
            SELECT 1
            FROM lendings
            WHERE book_id = ? AND status = 'borrowed'
            LIMIT 1
        `).get(req.params.id);

        if (activeLending) {
            return res.status(409).json({ error: 'Ödünçte olan kitap silinemez.' });
        }

        const history = db.prepare(`SELECT 1 FROM lendings WHERE book_id = ? LIMIT 1`).get(req.params.id);
        if (history) {
            return res.status(409).json({ error: 'Ödünç geçmişi olan kitap silinemez.' });
        }

        const result = db.prepare(`DELETE FROM books WHERE id = ?`).run(req.params.id);
        if (!result.changes) {
            return res.status(404).json({ error: 'Kitap bulunamadı.' });
        }

        return res.json({ ok: true });
    } catch (error) {
        return next(error);
    }
});

app.get('/api/students', (req, res) => {
    res.json(listStudents(String(req.query.search ?? '')));
});

app.post('/api/students', (req, res, next) => {
    try {
        const student = createStudent(req.body ?? {});
        res.status(201).json(student);
    } catch (error) {
        next(error);
    }
});

app.put('/api/students/:id', (req, res, next) => {
    try {
        updateStudent(req.params.id, req.body ?? {});
        res.json({ ok: true });
    } catch (error) {
        next(error);
    }
});

app.delete('/api/students/:id', (req, res, next) => {
    try {
        const hasLendingHistory = db.prepare(`SELECT 1 FROM lendings WHERE student_id = ? LIMIT 1`).get(req.params.id);
        if (hasLendingHistory) {
            return res.status(409).json({ error: 'Ödünç geçmişi olan öğrenci silinemez.' });
        }

        const result = db.prepare(`DELETE FROM students WHERE id = ?`).run(req.params.id);
        if (!result.changes) {
            return res.status(404).json({ error: 'Öğrenci bulunamadı.' });
        }

        return res.json({ ok: true });
    } catch (error) {
        return next(error);
    }
});

app.post('/api/students/import', (req, res, next) => {
    try {
        const summary = importStudentsTransaction(req.body);
        res.json({ ok: true, summary });
    } catch (error) {
        next(error);
    }
});

app.post('/api/students/import-file', (req, res, next) => {
    try {
        const fileName = normalizeText(req.body?.fileName, 'Dosya adı', 255);
        const contentBase64 = normalizeText(req.body?.contentBase64, 'Dosya içeriği', 20 * 1024 * 1024);
        const students = parseStudentsFromImportedFile(fileName, contentBase64);
        const summary = importStudentsTransaction(students);
        res.json({ ok: true, summary });
    } catch (error) {
        next(error);
    }
});

app.delete('/api/students', (_req, res, next) => {
    try {
        const summary = deleteAllStudentsTransaction();
        res.json({ ok: true, summary });
    } catch (error) {
        next(error);
    }
});

app.get('/api/lendings', (req, res) => {
    res.json(listLendings(String(req.query.search ?? '')));
});

app.get('/api/dashboard/alerts', (_req, res) => {
    res.json(buildAlertsSummary());
});

app.post('/api/lendings', (req, res, next) => {
    try {
        const studentId = normalizeText(req.body?.studentId, 'Öğrenci seçimi', 128);
        const bookId = normalizeText(req.body?.bookId, 'Kitap seçimi', 128);
        lendBookTransaction(studentId, bookId);
        res.status(201).json({ ok: true });
    } catch (error) {
        next(error);
    }
});

app.post('/api/lendings/:id/return', (req, res, next) => {
    try {
        returnBookTransaction(req.params.id);
        res.json({ ok: true });
    } catch (error) {
        next(error);
    }
});

app.post('/api/lendings/quick-return', (req, res, next) => {
    try {
        const result = quickReturnTransaction(req.body?.barcode);
        res.json({ ok: true, lending: result });
    } catch (error) {
        next(error);
    }
});

app.get('/api/backup/export', (_req, res) => {
    const payload = {
        version: '2.0',
        date: nowIso(),
        data: {
            books: listBooks('').map((book) => ({
                ...book
            })),
            students: listStudents(''),
            lendings: listLendings('').map((lending) => ({
                id: lending.id,
                studentId: lending.studentId,
                bookId: lending.bookId,
                lendDate: lending.lendDate,
                dueDate: lending.dueDate,
                returnDate: lending.returnDate,
                status: lending.status
            }))
        }
    };

    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="library_backup_${new Date().toISOString().slice(0, 10)}.json"`);
    res.send(JSON.stringify(payload, null, 2));
});

app.post('/api/backup/import', (req, res, next) => {
    try {
        restoreBackupTransaction(req.body);
        res.json({ ok: true });
    } catch (error) {
        next(error);
    }
});

app.post('/api/backup/preview', (req, res, next) => {
    try {
        res.json(buildBackupPreview(req.body));
    } catch (error) {
        next(error);
    }
});

app.get('/api/reports/students.xlsx', async (_req, res, next) => {
    const rows = listStudents('').map((student) => ({
        'Öğrenci No': student.number,
        'Ad Soyad': student.name,
        'Sınıf': student.class
    }));
    sendWorkbook(res, 'ogrenci_listesi.xlsx', 'Öğrenciler', rows, next);
});

app.get('/api/reports/books.xlsx', async (_req, res, next) => {
    const rows = listBooks('').map((book) => ({
        'Kitap Adı': book.title,
        Yazar: book.author,
        ISBN: book.isbn,
        'Kopya No': book.copyNumber,
        Durum: book.status === 'available' ? 'Müsait' : 'Ödünç Verildi'
    }));
    sendWorkbook(res, 'kitap_listesi.xlsx', 'Kitaplar', rows, next);
});

app.get('/api/reports/borrowed.xlsx', async (_req, res, next) => {
    const rows = listLendings('')
        .filter((lending) => lending.status === 'borrowed')
        .map((lending) => ({
            'Kitap Adı': lending.bookTitle,
            Yazar: lending.bookAuthor,
            'Öğrenci Adı': lending.studentName,
            'Öğrenci No': lending.studentNumber,
            'Ödünç Tarihi': new Date(lending.lendDate).toLocaleDateString('tr-TR'),
            'Teslim Tarihi': new Date(lending.dueDate).toLocaleDateString('tr-TR')
        }));
    sendWorkbook(res, 'odunc_kitaplar.xlsx', 'Ödünç Kitaplar', rows, next);
});

app.get('/api/reports/returned.xlsx', async (_req, res, next) => {
    const rows = listLendings('')
        .filter((lending) => lending.status === 'returned')
        .map((lending) => ({
            'Kitap Adı': lending.bookTitle,
            Yazar: lending.bookAuthor,
            'Öğrenci Adı': lending.studentName,
            'Öğrenci No': lending.studentNumber,
            'Ödünç Tarihi': new Date(lending.lendDate).toLocaleDateString('tr-TR'),
            'İade Tarihi': lending.returnDate ? new Date(lending.returnDate).toLocaleDateString('tr-TR') : ''
        }));
    sendWorkbook(res, 'iade_kitaplar.xlsx', 'İade Kitaplar', rows, next);
});

app.get('/api/reports/summary', (_req, res) => {
    res.json(buildAdvancedReports());
});

app.get('/api/reports/top-books.xlsx', (_req, res, next) => {
    const rows = buildAdvancedReports().topBooks.map((item) => ({
        'Kitap Adı': item.title,
        Yazar: item.author,
        ISBN: item.isbn,
        'Ödünç Sayısı': item.lendCount,
        'Aktif Ödünç': item.activeCount,
        'İade Edilen': item.returnedCount
    }));
    sendWorkbook(res, 'en_cok_okunan_kitaplar.xlsx', 'Top Kitaplar', rows, next);
});

app.get('/api/reports/class-usage.xlsx', (_req, res, next) => {
    const rows = buildAdvancedReports().classUsage.map((item) => ({
        Sınıf: item.className,
        'Ödünç Sayısı': item.lendCount,
        'Öğrenci Sayısı': item.studentCount,
        'Aktif Ödünç': item.activeCount
    }));
    sendWorkbook(res, 'sinif_bazli_kullanim.xlsx', 'Sınıf Kullanım', rows, next);
});

app.get('/api/reports/monthly-circulation.xlsx', (_req, res, next) => {
    const rows = buildAdvancedReports().monthlyCirculation.map((item) => ({
        Ay: item.month,
        'Ödünç Sayısı': item.lendCount,
        'İade Sayısı': item.returnCount,
        'Aktif Ödünç': item.activeCount
    }));
    sendWorkbook(res, 'aylik_dolasim.xlsx', 'Aylık Dolaşım', rows, next);
});

app.get('/api/reports/students.csv', (_req, res) => {
    sendCsv(res, 'ogrenci_listesi.csv', listStudents('').map((student) => ({
        'Öğrenci No': student.number,
        'Ad Soyad': student.name,
        'Sınıf': student.class
    })));
});

app.get('/api/reports/books.csv', (_req, res) => {
    sendCsv(res, 'kitap_listesi.csv', listBooks('').map((book) => ({
        'Kitap Adı': book.title,
        Yazar: book.author,
        ISBN: book.isbn,
        'Kopya No': book.copyNumber,
        Durum: book.status === 'available' ? 'Müsait' : 'Ödünç Verildi'
    })));
});

app.get('/api/reports/borrowed.csv', (_req, res) => {
    sendCsv(res, 'odunc_kitaplar.csv', listLendings('')
        .filter((lending) => lending.status === 'borrowed')
        .map((lending) => ({
            'Kitap Adı': lending.bookTitle,
            Yazar: lending.bookAuthor,
            'Öğrenci Adı': lending.studentName,
            'Öğrenci No': lending.studentNumber,
            'Ödünç Tarihi': new Date(lending.lendDate).toLocaleDateString('tr-TR'),
            'Teslim Tarihi': new Date(lending.dueDate).toLocaleDateString('tr-TR')
        })));
});

app.get('/api/reports/returned.csv', (_req, res) => {
    sendCsv(res, 'iade_kitaplar.csv', listLendings('')
        .filter((lending) => lending.status === 'returned')
        .map((lending) => ({
            'Kitap Adı': lending.bookTitle,
            Yazar: lending.bookAuthor,
            'Öğrenci Adı': lending.studentName,
            'Öğrenci No': lending.studentNumber,
            'Ödünç Tarihi': new Date(lending.lendDate).toLocaleDateString('tr-TR'),
            'İade Tarihi': lending.returnDate ? new Date(lending.returnDate).toLocaleDateString('tr-TR') : ''
        })));
});

app.get('/api/reports/top-books.csv', (_req, res) => {
    sendCsv(res, 'en_cok_okunan_kitaplar.csv', buildAdvancedReports().topBooks.map((item) => ({
        'Kitap Adı': item.title,
        Yazar: item.author,
        ISBN: item.isbn,
        'Ödünç Sayısı': item.lendCount,
        'Aktif Ödünç': item.activeCount,
        'İade Edilen': item.returnedCount
    })));
});

app.get('/api/reports/class-usage.csv', (_req, res) => {
    sendCsv(res, 'sinif_bazli_kullanim.csv', buildAdvancedReports().classUsage.map((item) => ({
        Sınıf: item.className,
        'Ödünç Sayısı': item.lendCount,
        'Öğrenci Sayısı': item.studentCount,
        'Aktif Ödünç': item.activeCount
    })));
});

app.get('/api/reports/monthly-circulation.csv', (_req, res) => {
    sendCsv(res, 'aylik_dolasim.csv', buildAdvancedReports().monthlyCirculation.map((item) => ({
        Ay: item.month,
        'Ödünç Sayısı': item.lendCount,
        'İade Sayısı': item.returnCount,
        'Aktif Ödünç': item.activeCount
    })));
});

app.get('*', (_req, res) => {
    res.sendFile(path.join(__dirname, 'index.html'));
});

app.use((error, _req, res, _next) => {
    const message = error?.code === 'SQLITE_CONSTRAINT_UNIQUE'
        ? 'Bu kayıt zaten mevcut.'
        : error?.message || 'Beklenmeyen bir hata oluştu.';
    const statusCode = error?.code === 'SQLITE_CONSTRAINT_UNIQUE' ? 409 : 400;
    res.status(statusCode).json({ error: message });
});

function openBrowser(url) {
    if (process.env.NO_OPEN_BROWSER === '1') {
        return;
    }

    const platform = os.platform();
    const command = platform === 'win32'
        ? `start "" "${url}"`
        : platform === 'darwin'
            ? `open "${url}"`
            : `xdg-open "${url}"`;

    exec(command, () => {});
}

app.listen(port, '127.0.0.1', () => {
    const url = `http://127.0.0.1:${port}`;
    console.log(`Okul Kutuphane Sistemi hazir: ${url}`);
    openBrowser(url);
});
