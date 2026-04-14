(function () {
    const state = {
        books: [],
        allBooks: [],
        students: [],
        allStudents: [],
        lendings: [],
        alerts: null,
        reports: null,
        currentEditingBook: null,
        currentEditingStudent: null,
        barcodeDebounceTimer: null,
        activeSuggestionList: null
    };

    const elements = {
        nav: document.getElementById('mainNav'),
        bookForm: document.getElementById('bookForm'),
        studentForm: document.getElementById('studentForm'),
        editBookForm: document.getElementById('editBookForm'),
        editStudentForm: document.getElementById('editStudentForm'),
        bookSearch: document.getElementById('bookSearch'),
        studentSearch: document.getElementById('studentSearch'),
        searchLendings: document.getElementById('searchLendings'),
        barcodeInput: document.getElementById('barcodeInput'),
        lendingStudent: document.getElementById('lendingStudent'),
        lendingBook: document.getElementById('lendingBook'),
        studentSuggestions: document.getElementById('studentSuggestions'),
        bookSuggestions: document.getElementById('bookSuggestions'),
        selectedStudentId: document.getElementById('selectedStudentId'),
        selectedBookId: document.getElementById('selectedBookId'),
        overdueCount: document.getElementById('overdueCount'),
        dueTodayCount: document.getElementById('dueTodayCount'),
        dueSoonCount: document.getElementById('dueSoonCount'),
        borrowedCount: document.getElementById('borrowedCount'),
        urgentAlertsList: document.getElementById('urgentAlertsList'),
        quickReturnInput: document.getElementById('quickReturnInput'),
        quickReturnButton: document.getElementById('quickReturnButton'),
        quickReturnStatus: document.getElementById('quickReturnStatus'),
        previewBackupButton: document.getElementById('previewBackupButton'),
        backupPreview: document.getElementById('backupPreview'),
        previewBooksCount: document.getElementById('previewBooksCount'),
        previewStudentsCount: document.getElementById('previewStudentsCount'),
        previewLendingsCount: document.getElementById('previewLendingsCount'),
        backupPreviewMeta: document.getElementById('backupPreviewMeta'),
        backupPreviewWarnings: document.getElementById('backupPreviewWarnings'),
        reportTotalLendings: document.getElementById('reportTotalLendings'),
        reportTopBook: document.getElementById('reportTopBook'),
        reportTopClass: document.getElementById('reportTopClass'),
        reportLatestMonth: document.getElementById('reportLatestMonth'),
        topBooksReport: document.getElementById('topBooksReport'),
        classUsageReport: document.getElementById('classUsageReport'),
        monthlyCirculationReport: document.getElementById('monthlyCirculationReport'),
        booksList: document.getElementById('booksList'),
        studentsList: document.getElementById('studentsList'),
        lendingsList: document.getElementById('lendingsList'),
        restoreFile: document.getElementById('restoreFile'),
        studentImport: document.getElementById('studentImport'),
        createBackupButton: document.getElementById('createBackupButton'),
        restoreBackupButton: document.getElementById('restoreBackupButton'),
        importStudentsButton: document.getElementById('importStudentsButton'),
        deleteAllStudentsButton: document.getElementById('deleteAllStudentsButton'),
        lendBookButton: document.getElementById('lendBookButton')
    };

    async function api(url, options = {}) {
        const response = await fetch(url, {
            headers: {
                'Content-Type': 'application/json',
                ...(options.headers || {})
            },
            ...options
        });

        if (!response.ok) {
            let message = 'İşlem sırasında bir hata oluştu.';
            try {
                const errorPayload = await response.json();
                message = errorPayload.error || message;
            } catch (_error) {
                message = response.statusText || message;
            }
            throw new Error(message);
        }

        const contentType = response.headers.get('content-type') || '';
        if (contentType.includes('application/json')) {
            return response.json();
        }

        return response.blob();
    }

    function debounce(fn, wait) {
        let timer;
        return (...args) => {
            clearTimeout(timer);
            timer = setTimeout(() => fn(...args), wait);
        };
    }

    function showSection(sectionId) {
        document.querySelectorAll('.section').forEach((section) => {
            section.classList.toggle('hidden', section.id !== sectionId);
        });
    }

    function openPopup(popupId) {
        const popup = document.getElementById(popupId);
        popup.classList.add('active');
        popup.setAttribute('aria-hidden', 'false');
    }

    function closePopup(popupId) {
        const popup = document.getElementById(popupId);
        popup.classList.remove('active');
        popup.setAttribute('aria-hidden', 'true');
    }

    function createCell(value) {
        const td = document.createElement('td');
        td.textContent = value;
        return td;
    }

    function countTurkishLetters(text) {
        const matches = String(text ?? '').match(/[çğıöşüÇĞİÖŞÜ]/g);
        return matches ? matches.length : 0;
    }

    function normalizeBookText(value) {
        return String(value ?? '').normalize('NFC').trim();
    }

    function scoreBookCandidate(candidate) {
        return countTurkishLetters(candidate.title) * 3 + countTurkishLetters(candidate.author);
    }

    function selectBestBookCandidate(candidates, fallbackIsbn) {
        const validCandidates = candidates
            .filter(Boolean)
            .map((candidate) => ({
                title: normalizeBookText(candidate.title) || 'Bilinmiyor',
                author: normalizeBookText(candidate.author) || 'Bilinmiyor',
                isbn: normalizeBookText(candidate.isbn) || fallbackIsbn
            }));

        if (!validCandidates.length) {
            return null;
        }

        return validCandidates
            .slice()
            .sort((a, b) => scoreBookCandidate(b) - scoreBookCandidate(a))[0];
    }

    function createPriorityBadge(priority) {
        const badge = document.createElement('span');
        badge.className = `priority-badge ${priority}`;
        badge.textContent = ({
            critical: 'Gecikmiş',
            high: 'Bugün',
            medium: 'Yaklaşıyor',
            normal: 'Normal'
        })[priority] || 'Normal';
        return badge;
    }

    function createButton(label, className, onClick) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = className;
        button.textContent = label;
        button.addEventListener('click', onClick);
        return button;
    }

    function createTable(headers) {
        const table = document.createElement('table');
        table.className = 'list-table';

        const thead = document.createElement('thead');
        const headRow = document.createElement('tr');
        headers.forEach((header) => {
            const th = document.createElement('th');
            th.textContent = header;
            headRow.appendChild(th);
        });
        thead.appendChild(headRow);
        table.appendChild(thead);

        const tbody = document.createElement('tbody');
        table.appendChild(tbody);
        return { table, tbody };
    }

    async function refreshBooks(search = '') {
        state.books = await api(`/api/books?search=${encodeURIComponent(search)}`);
        renderBooks();
    }

    async function refreshStudents(search = '') {
        state.students = await api(`/api/students?search=${encodeURIComponent(search)}`);
        renderStudents();
    }

    async function refreshLendings(search = '') {
        state.lendings = await api(`/api/lendings?search=${encodeURIComponent(search)}`);
        renderLendings();
    }

    async function refreshCatalogs() {
        const [books, students] = await Promise.all([
            api('/api/books'),
            api('/api/students')
        ]);
        state.allBooks = books;
        state.allStudents = students;
    }

    async function refreshAlerts() {
        try {
            const payload = await api('/api/dashboard/alerts');
            state.alerts = {
                counts: {
                    overdue: Number(payload?.counts?.overdue ?? 0),
                    dueToday: Number(payload?.counts?.dueToday ?? 0),
                    dueSoon: Number(payload?.counts?.dueSoon ?? 0),
                    borrowed: Number(payload?.counts?.borrowed ?? 0)
                },
                urgent: Array.isArray(payload?.urgent) ? payload.urgent : []
            };
        } catch (_error) {
            state.alerts = {
                counts: {
                    overdue: 0,
                    dueToday: 0,
                    dueSoon: 0,
                    borrowed: 0
                },
                urgent: []
            };
        }
        renderAlerts();
    }

    async function refreshReports() {
        try {
            state.reports = await api('/api/reports/summary');
        } catch (_error) {
            state.reports = {
                topBooks: [],
                classUsage: [],
                monthlyCirculation: [],
                totals: {
                    lendings: 0
                }
            };
        }
        renderReports();
    }

    async function refreshAll() {
        await Promise.all([
            refreshBooks(elements.bookSearch.value.trim()),
            refreshStudents(elements.studentSearch.value.trim()),
            refreshLendings(elements.searchLendings.value.trim()),
            refreshCatalogs(),
            refreshAlerts(),
            refreshReports()
        ]);
    }

    function renderBooks() {
        elements.booksList.innerHTML = '';
        const { table, tbody } = createTable(['Kitap Adı', 'Yazar', 'ISBN', 'Kopya No', 'Durum', 'İşlemler']);

        state.books.forEach((book) => {
            const tr = document.createElement('tr');
            tr.appendChild(createCell(book.title));
            tr.appendChild(createCell(book.author));
            tr.appendChild(createCell(book.isbn));
            tr.appendChild(createCell(String(book.copyNumber)));
            tr.appendChild(createCell(book.status === 'available' ? 'Müsait' : 'Ödünç Verildi'));

            const actionCell = document.createElement('td');
            actionCell.appendChild(createButton('Düzenle', 'action-btn edit-btn', () => {
                state.currentEditingBook = book;
                document.getElementById('editBookTitle').value = book.title;
                document.getElementById('editBookAuthor').value = book.author;
                document.getElementById('editBookISBN').value = book.isbn;
                document.getElementById('editBookCopyCount').value = String(
                    state.allBooks.filter((item) => item.isbn === book.isbn).length || 1
                );
                openPopup('editBookPopup');
            }));
            actionCell.appendChild(createButton('Sil', 'action-btn delete-btn', async () => {
                if (!window.confirm('Bu kitabı silmek istediğinize emin misiniz?')) {
                    return;
                }
                try {
                    await api(`/api/books/${encodeURIComponent(book.id)}`, { method: 'DELETE' });
                    await refreshBooks(elements.bookSearch.value.trim());
                    await refreshCatalogs();
                    await refreshLendings(elements.searchLendings.value.trim());
                } catch (error) {
                    window.alert(error.message);
                }
            }));

            tr.appendChild(actionCell);
            tbody.appendChild(tr);
        });

        elements.booksList.appendChild(table);
    }

    function renderStudents() {
        elements.studentsList.innerHTML = '';
        const { table, tbody } = createTable(['Öğrenci No', 'Ad Soyad', 'Sınıf', 'İşlemler']);

        state.students.forEach((student) => {
            const tr = document.createElement('tr');
            tr.appendChild(createCell(student.number));
            tr.appendChild(createCell(student.name));
            tr.appendChild(createCell(student.class));

            const actionCell = document.createElement('td');
            actionCell.appendChild(createButton('Düzenle', 'action-btn edit-btn', () => {
                state.currentEditingStudent = student;
                document.getElementById('editStudentNumber').value = student.number;
                document.getElementById('editStudentName').value = student.name;
                document.getElementById('editStudentClass').value = student.class;
                openPopup('editStudentPopup');
            }));
            actionCell.appendChild(createButton('Sil', 'action-btn delete-btn', async () => {
                if (!window.confirm('Bu öğrenciyi silmek istediğinize emin misiniz?')) {
                    return;
                }
                try {
                    await api(`/api/students/${encodeURIComponent(student.id)}`, { method: 'DELETE' });
                    await refreshStudents(elements.studentSearch.value.trim());
                    await refreshLendings(elements.searchLendings.value.trim());
                } catch (error) {
                    window.alert(error.message);
                }
            }));

            tr.appendChild(actionCell);
            tbody.appendChild(tr);
        });

        elements.studentsList.appendChild(table);
    }

    function renderLendings() {
        elements.lendingsList.innerHTML = '';
        const { table, tbody } = createTable(['Kitap', 'Öğrenci', 'Ödünç Tarihi', 'İade Tarihi', 'Öncelik', 'Durum', 'İşlem']);
        const now = new Date();

        state.lendings.forEach((lending) => {
            const tr = document.createElement('tr');
            const dueDate = new Date(lending.dueDate);
            const lendDate = new Date(lending.lendDate);
            const isOverdue = lending.status === 'borrowed' && dueDate < now;
            const daysUntilDue = Math.ceil((dueDate.getTime() - now.getTime()) / (1000 * 60 * 60 * 24));
            let priority = 'normal';
            if (lending.status === 'borrowed') {
                if (isOverdue) {
                    priority = 'critical';
                } else if (daysUntilDue === 0) {
                    priority = 'high';
                } else if (daysUntilDue <= 3) {
                    priority = 'medium';
                }
            }

            if (priority !== 'normal') {
                tr.classList.add(`lending-row-${priority}`);
            }

            tr.appendChild(createCell(lending.bookTitle));
            tr.appendChild(createCell(`${lending.studentName} (${lending.studentNumber})`));
            tr.appendChild(createCell(lendDate.toLocaleDateString('tr-TR')));
            tr.appendChild(createCell(dueDate.toLocaleDateString('tr-TR')));
            const priorityCell = document.createElement('td');
            if (lending.status === 'borrowed') {
                priorityCell.appendChild(createPriorityBadge(priority));
            } else {
                priorityCell.textContent = '-';
            }
            tr.appendChild(priorityCell);
            tr.appendChild(createCell(lending.status === 'borrowed' ? 'Ödünç Verildi' : 'İade Edildi'));

            const actionCell = document.createElement('td');
            if (lending.status === 'borrowed') {
                actionCell.appendChild(createButton('İade Al', 'action-btn', async () => {
                    try {
                        await api(`/api/lendings/${encodeURIComponent(lending.id)}/return`, { method: 'POST' });
                        await refreshAll();
                    } catch (error) {
                        window.alert(error.message);
                    }
                }));
            } else {
                actionCell.textContent = lending.returnDate
                    ? new Date(lending.returnDate).toLocaleDateString('tr-TR')
                    : '';
            }

            tr.appendChild(actionCell);
            tbody.appendChild(tr);
        });

        elements.lendingsList.appendChild(table);
    }

    function renderAlerts() {
        if (!state.alerts) {
            return;
        }

        const counts = state.alerts.counts || {
            overdue: 0,
            dueToday: 0,
            dueSoon: 0,
            borrowed: 0
        };
        const urgent = Array.isArray(state.alerts.urgent) ? state.alerts.urgent : [];

        elements.overdueCount.textContent = String(counts.overdue);
        elements.dueTodayCount.textContent = String(counts.dueToday);
        elements.dueSoonCount.textContent = String(counts.dueSoon);
        elements.borrowedCount.textContent = String(counts.borrowed);

        elements.urgentAlertsList.innerHTML = '';
        if (!urgent.length) {
            elements.urgentAlertsList.textContent = 'Şu anda acil uyarı gerektiren kayıt yok.';
            return;
        }

        urgent.forEach((item) => {
            const div = document.createElement('div');
            div.className = `urgent-alert-item ${item.priority}`;

            const details = document.createElement('div');
            details.innerHTML = `
                <strong>${item.bookTitle}</strong>
                <div class="urgent-alert-meta">${item.studentName} (${item.studentNumber})</div>
            `;

            const due = document.createElement('div');
            due.className = 'urgent-alert-meta';
            due.textContent = new Date(item.dueDate).toLocaleDateString('tr-TR');

            div.appendChild(details);
            div.appendChild(due);
            elements.urgentAlertsList.appendChild(div);
        });
    }

    function renderMiniList(container, items, renderRight) {
        container.innerHTML = '';
        if (!items.length) {
            container.textContent = 'Henüz gösterilecek veri yok.';
            return;
        }

        items.forEach((item) => {
            const row = document.createElement('div');
            row.className = 'mini-report-item';

            const left = document.createElement('div');
            const title = document.createElement('strong');
            title.textContent = item.title;
            const meta = document.createElement('span');
            meta.textContent = item.meta;
            left.appendChild(title);
            left.appendChild(meta);

            const right = document.createElement('strong');
            right.textContent = renderRight(item);

            row.appendChild(left);
            row.appendChild(right);
            container.appendChild(row);
        });
    }

    function renderReports() {
        const reports = state.reports || {
            topBooks: [],
            classUsage: [],
            monthlyCirculation: [],
            totals: { lendings: 0 }
        };

        elements.reportTotalLendings.textContent = String(reports.totals?.lendings ?? 0);
        elements.reportTopBook.textContent = reports.topBooks?.[0]?.title || '-';
        elements.reportTopClass.textContent = reports.classUsage?.[0]?.className || '-';
        elements.reportLatestMonth.textContent = reports.monthlyCirculation?.at(-1)?.month || '-';

        renderMiniList(
            elements.topBooksReport,
            (reports.topBooks || []).slice(0, 5).map((item) => ({
                title: item.title,
                meta: `${item.author} • ISBN ${item.isbn || '-'}`,
                value: `${item.lendCount} ödünç`
            })),
            (item) => item.value
        );

        renderMiniList(
            elements.classUsageReport,
            (reports.classUsage || []).slice(0, 6).map((item) => ({
                title: item.className,
                meta: `${item.studentCount} öğrenci`,
                value: `${item.lendCount} işlem`
            })),
            (item) => item.value
        );

        renderMiniList(
            elements.monthlyCirculationReport,
            (reports.monthlyCirculation || []).slice(-6).reverse().map((item) => ({
                title: item.month,
                meta: `${item.returnCount} iade`,
                value: `${item.lendCount} ödünç`
            })),
            (item) => item.value
        );
    }

    function renderSuggestions(container, items, formatter, onSelect) {
        container.innerHTML = '';
        if (!items.length) {
            state.activeSuggestionList = null;
            return;
        }

        items.forEach((item) => {
            const div = document.createElement('div');
            div.className = 'suggestion-item';
            div.textContent = formatter(item);
            div.addEventListener('click', () => {
                onSelect(item);
                container.innerHTML = '';
                state.activeSuggestionList = null;
            });
            container.appendChild(div);
        });

        state.activeSuggestionList = {
            container,
            items,
            onSelect,
            activeIndex: 0
        };
        updateSuggestionSelection();
    }

    function updateSuggestionSelection() {
        if (!state.activeSuggestionList) {
            return;
        }

        const children = Array.from(state.activeSuggestionList.container.children);
        children.forEach((child, index) => {
            child.classList.toggle('active', index === state.activeSuggestionList.activeIndex);
        });
    }

    function moveSuggestionSelection(direction) {
        if (!state.activeSuggestionList) {
            return;
        }

        const length = state.activeSuggestionList.items.length;
        state.activeSuggestionList.activeIndex = (state.activeSuggestionList.activeIndex + direction + length) % length;
        updateSuggestionSelection();
    }

    function commitSuggestionSelection() {
        if (!state.activeSuggestionList) {
            return false;
        }

        const selected = state.activeSuggestionList.items[state.activeSuggestionList.activeIndex];
        state.activeSuggestionList.onSelect(selected);
        state.activeSuggestionList.container.innerHTML = '';
        state.activeSuggestionList = null;
        return true;
    }

    function clearSuggestions(container) {
        container.innerHTML = '';
        if (state.activeSuggestionList?.container === container) {
            state.activeSuggestionList = null;
        }
    }

    function normalizeSearchText(value) {
        return String(value ?? '')
            .toLocaleLowerCase('tr-TR')
            .replace(/\s+/g, ' ')
            .trim();
    }

    function normalizeImportText(value) {
        return String(value ?? '')
            .replace(/\s+/g, ' ')
            .trim();
    }

    async function parseStudentImportFile(file) {
        const fileName = file.name.toLocaleLowerCase('tr-TR');
        if (fileName.endsWith('.json')) {
            return {
                endpoint: '/api/students/import',
                payload: JSON.parse(await file.text())
            };
        }

        if (fileName.endsWith('.doc') || fileName.endsWith('.rtf')) {
            const bytes = new Uint8Array(await file.arrayBuffer());
            let binary = '';
            for (const byte of bytes) {
                binary += String.fromCharCode(byte);
            }
            return {
                endpoint: '/api/students/import-file',
                payload: {
                    fileName: file.name,
                    contentBase64: btoa(binary)
                }
            };
        }

        throw new Error('En doğru içe aktarma için DOC veya RTF dosyası kullanın.');
    }

    async function searchStudents(query) {
        const trimmed = normalizeSearchText(query);
        if (!trimmed) {
            clearSuggestions(elements.studentSuggestions);
            return;
        }

        const matches = state.allStudents.filter((student) => {
            const haystack = normalizeSearchText(`${student.name} ${student.number} ${student.class}`);
            return haystack.includes(trimmed);
        }).slice(0, 8);

        renderSuggestions(
            elements.studentSuggestions,
            matches,
            (student) => `${student.name} (${student.number})`,
            (student) => {
                elements.lendingStudent.value = student.name;
                elements.selectedStudentId.value = student.id;
            }
        );
    }

    async function searchBooks(query) {
        const trimmed = normalizeSearchText(query);
        if (!trimmed) {
            clearSuggestions(elements.bookSuggestions);
            return;
        }

        const availableBooks = state.allBooks.filter((book) => {
            if (book.status !== 'available') {
                return false;
            }
            const haystack = normalizeSearchText(`${book.title} ${book.author} ${book.isbn} ${book.copyNumber}`);
            return haystack.includes(trimmed);
        }).slice(0, 8);

        renderSuggestions(
            elements.bookSuggestions,
            availableBooks,
            (book) => `${book.title} (Kopya No: ${book.copyNumber})`,
            (book) => {
                elements.lendingBook.value = book.title;
                elements.selectedBookId.value = book.id;
            }
        );
    }

    function clearLendingForm() {
        elements.lendingStudent.value = '';
        elements.lendingBook.value = '';
        elements.selectedStudentId.value = '';
        elements.selectedBookId.value = '';
        clearSuggestions(elements.studentSuggestions);
        clearSuggestions(elements.bookSuggestions);
    }

    function setQuickReturnStatus(message, type = '') {
        elements.quickReturnStatus.textContent = message;
        elements.quickReturnStatus.className = `quick-return-status ${type}`.trim();
    }

    async function handleQuickReturn() {
        const barcode = elements.quickReturnInput.value.trim();
        if (!barcode) {
            setQuickReturnStatus('Önce bir barkod okutun.', 'error');
            return;
        }

        try {
            const response = await api('/api/lendings/quick-return', {
                method: 'POST',
                body: JSON.stringify({ barcode })
            });
            const lending = response.lending;
            setQuickReturnStatus(`${lending.title} / Kopya ${lending.copyNumber} iade alındı.`, 'success');
            elements.quickReturnInput.value = '';
            await refreshAll();
            elements.quickReturnInput.focus();
        } catch (error) {
            setQuickReturnStatus(error.message, 'error');
        }
    }

    async function fetchBookInfo(isbn) {
        const localMatch = state.allBooks.find((book) => book.isbn === isbn);
        if (localMatch) {
            return {
                title: normalizeBookText(localMatch.title),
                author: normalizeBookText(localMatch.author),
                isbn
            };
        }

        try {
            const response = await api(`/api/books/lookup?isbn=${encodeURIComponent(isbn)}`);
            return {
                title: normalizeBookText(response.title),
                author: normalizeBookText(response.author),
                isbn: normalizeBookText(response.isbn || isbn)
            };
        } catch (_error) {
            return null;
        }
    }

    async function handleBarcodeSearch() {
        const isbn = elements.barcodeInput.value.trim();
        if (!isbn) {
            return;
        }

        document.getElementById('bookTitle').value = '';
        document.getElementById('bookAuthor').value = '';
        document.getElementById('bookISBN').value = isbn;

        const bookInfo = await fetchBookInfo(isbn);
        if (bookInfo) {
            document.getElementById('bookTitle').value = bookInfo.title;
            document.getElementById('bookAuthor').value = bookInfo.author;
            document.getElementById('bookISBN').value = bookInfo.isbn;
            document.getElementById('copyCount').focus();
            return;
        }

        window.alert('Kitap bilgisi bulunamadı, lütfen elle bilgi girin.');
        document.getElementById('bookTitle').focus();
    }

    async function downloadBackup() {
        try {
            const response = await fetch('/api/backup/export');
            if (!response.ok) {
                throw new Error('Yedek oluşturulamadı.');
            }
            const blob = await response.blob();
            const url = URL.createObjectURL(blob);
            const anchor = document.createElement('a');
            anchor.href = url;
            anchor.download = `library_backup_${new Date().toISOString().slice(0, 10)}.json`;
            anchor.click();
            URL.revokeObjectURL(url);
        } catch (error) {
            window.alert(error.message);
        }
    }

    async function restoreBackup() {
        const file = elements.restoreFile.files[0];
        if (!file) {
            window.alert('Lütfen bir yedek dosyası seçin.');
            return;
        }

        if (!window.confirm('Mevcut veriler silinip yedekten yüklenecek. Devam etmek istiyor musunuz?')) {
            return;
        }

        try {
            const payload = JSON.parse(await file.text());
            await api('/api/backup/import', {
                method: 'POST',
                body: JSON.stringify(payload)
            });
            elements.restoreFile.value = '';
            await refreshAll();
            window.alert('Yedek başarıyla geri yüklendi.');
        } catch (error) {
            window.alert(error.message);
        }
    }

    function renderBackupPreview(preview) {
        elements.backupPreview.classList.remove('hidden');
        elements.previewBooksCount.textContent = String(preview.counts?.books ?? 0);
        elements.previewStudentsCount.textContent = String(preview.counts?.students ?? 0);
        elements.previewLendingsCount.textContent = String(preview.counts?.lendings ?? 0);
        const dateLabel = preview.date ? new Date(preview.date).toLocaleString('tr-TR') : '-';
        elements.backupPreviewMeta.textContent = `Sürüm: ${preview.version || '-'} • Yedek tarihi: ${dateLabel}`;
        elements.backupPreviewWarnings.innerHTML = '';

        const warnings = Array.isArray(preview.warnings) ? preview.warnings : [];
        if (!warnings.length) {
            const ok = document.createElement('div');
            ok.className = 'preview-warning ok';
            ok.textContent = 'Belirgin çakışma tespit edilmedi. Yedek geri yüklemeye hazır görünüyor.';
            elements.backupPreviewWarnings.appendChild(ok);
            return;
        }

        warnings.forEach((warning) => {
            const div = document.createElement('div');
            div.className = 'preview-warning';
            div.textContent = warning;
            elements.backupPreviewWarnings.appendChild(div);
        });
    }

    async function previewBackup() {
        const file = elements.restoreFile.files[0];
        if (!file) {
            window.alert('Lütfen bir yedek dosyası seçin.');
            return;
        }

        try {
            const payload = JSON.parse(await file.text());
            const preview = await api('/api/backup/preview', {
                method: 'POST',
                body: JSON.stringify(payload)
            });
            renderBackupPreview(preview);
        } catch (error) {
            window.alert(error.message);
        }
    }

    async function importStudents() {
        const file = elements.studentImport.files[0];
        if (!file) {
            window.alert('Lütfen bir JSON, DOC veya RTF dosyası seçin.');
            return;
        }

        try {
            const request = await parseStudentImportFile(file);
            const response = await api(request.endpoint, {
                method: 'POST',
                body: JSON.stringify(request.payload)
            });
            elements.studentImport.value = '';
            clearLendingForm();
            await refreshAll();
            const summary = response?.summary || {};
            window.alert(`Öğrenci listesi içe aktarıldı. Yeni: ${summary.inserted ?? 0}, Güncellenen: ${summary.updated ?? 0}, Atlanan: ${summary.skipped ?? 0}.`);
        } catch (error) {
            window.alert(error.message);
        }
    }

    async function deleteAllStudents() {
        if (!window.confirm('Tüm öğrenciler silinecek. Öğrencilere bağlı ödünç kayıtları da temizlenecek. Devam etmek istiyor musunuz?')) {
            return;
        }

        try {
            const response = await api('/api/students', {
                method: 'DELETE'
            });
            clearLendingForm();
            elements.studentSearch.value = '';
            await refreshAll();
            const summary = response?.summary || {};
            window.alert(`Toplu silme tamamlandı. Öğrenci: ${summary.studentsDeleted ?? 0}, ödünç kaydı: ${summary.lendingsDeleted ?? 0}.`);
        } catch (error) {
            window.alert(error.message);
        }
    }

    function downloadReport(path) {
        window.location.href = path;
    }

    function bindSuggestionKeyboard(input, container) {
        input.addEventListener('keydown', (event) => {
            if (state.activeSuggestionList?.container !== container) {
                return;
            }

            if (event.key === 'ArrowDown') {
                event.preventDefault();
                moveSuggestionSelection(1);
            } else if (event.key === 'ArrowUp') {
                event.preventDefault();
                moveSuggestionSelection(-1);
            } else if (event.key === 'Enter') {
                if (commitSuggestionSelection()) {
                    event.preventDefault();
                }
            } else if (event.key === 'Escape') {
                clearSuggestions(container);
            }
        });
    }

    function bindEvents() {
        elements.nav.addEventListener('click', (event) => {
            const target = event.target.closest('[data-section]');
            if (target) {
                showSection(target.dataset.section);
            }
        });

        document.querySelectorAll('[data-close]').forEach((button) => {
            button.addEventListener('click', () => closePopup(button.dataset.close));
        });

        elements.bookForm.addEventListener('submit', async (event) => {
            event.preventDefault();
            try {
                await api('/api/books', {
                    method: 'POST',
                    body: JSON.stringify({
                        title: document.getElementById('bookTitle').value,
                        author: document.getElementById('bookAuthor').value,
                        isbn: document.getElementById('bookISBN').value,
                        copyCount: document.getElementById('copyCount').value
                    })
                });
                elements.bookForm.reset();
                elements.barcodeInput.value = '';
                document.getElementById('copyCount').value = '1';
                await refreshBooks(elements.bookSearch.value.trim());
                await refreshCatalogs();
                elements.barcodeInput.focus();
            } catch (error) {
                window.alert(error.message);
            }
        });

        elements.studentForm.addEventListener('submit', async (event) => {
            event.preventDefault();
            try {
                await api('/api/students', {
                    method: 'POST',
                    body: JSON.stringify({
                        number: document.getElementById('studentNumber').value,
                        name: document.getElementById('studentName').value,
                        class: document.getElementById('studentClass').value
                    })
                });
                elements.studentForm.reset();
                await refreshStudents(elements.studentSearch.value.trim());
                await refreshCatalogs();
            } catch (error) {
                window.alert(error.message);
            }
        });

        elements.editBookForm.addEventListener('submit', async (event) => {
            event.preventDefault();
            if (!state.currentEditingBook) {
                return;
            }

            try {
                await api(`/api/books/${encodeURIComponent(state.currentEditingBook.id)}`, {
                    method: 'PUT',
                    body: JSON.stringify({
                        title: document.getElementById('editBookTitle').value,
                        author: document.getElementById('editBookAuthor').value,
                        copyCount: document.getElementById('editBookCopyCount').value
                    })
                });
                closePopup('editBookPopup');
                await refreshAll();
            } catch (error) {
                window.alert(error.message);
            }
        });

        elements.editStudentForm.addEventListener('submit', async (event) => {
            event.preventDefault();
            if (!state.currentEditingStudent) {
                return;
            }

            try {
                await api(`/api/students/${encodeURIComponent(state.currentEditingStudent.id)}`, {
                    method: 'PUT',
                    body: JSON.stringify({
                        number: document.getElementById('editStudentNumber').value,
                        name: document.getElementById('editStudentName').value,
                        class: document.getElementById('editStudentClass').value
                    })
                });
                closePopup('editStudentPopup');
                await refreshStudents(elements.studentSearch.value.trim());
                await refreshCatalogs();
                await refreshLendings(elements.searchLendings.value.trim());
            } catch (error) {
                window.alert(error.message);
            }
        });

        elements.bookSearch.addEventListener('input', debounce(() => {
            refreshBooks(elements.bookSearch.value.trim()).catch((error) => window.alert(error.message));
        }, 150));

        elements.studentSearch.addEventListener('input', debounce(() => {
            refreshStudents(elements.studentSearch.value.trim()).catch((error) => window.alert(error.message));
        }, 150));

        elements.searchLendings.addEventListener('input', debounce(() => {
            refreshLendings(elements.searchLendings.value.trim()).catch((error) => window.alert(error.message));
        }, 150));

        elements.barcodeInput.addEventListener('input', () => {
            clearTimeout(state.barcodeDebounceTimer);
            state.barcodeDebounceTimer = setTimeout(() => {
                handleBarcodeSearch().catch((error) => window.alert(error.message));
            }, 400);
        });

        const debouncedStudentSearch = debounce((value) => {
            searchStudents(value);
        }, 150);
        const debouncedBookSearch = debounce((value) => {
            searchBooks(value);
        }, 150);

        elements.lendingStudent.addEventListener('input', (event) => {
            elements.selectedStudentId.value = '';
            debouncedStudentSearch(event.target.value);
        });

        elements.lendingBook.addEventListener('input', (event) => {
            elements.selectedBookId.value = '';
            debouncedBookSearch(event.target.value);
        });

        bindSuggestionKeyboard(elements.lendingStudent, elements.studentSuggestions);
        bindSuggestionKeyboard(elements.lendingBook, elements.bookSuggestions);

        elements.lendBookButton.addEventListener('click', async () => {
            if (!elements.selectedStudentId.value || !elements.selectedBookId.value) {
                window.alert('Lütfen öğrenci ve kitap seçiniz.');
                return;
            }

            try {
                await api('/api/lendings', {
                    method: 'POST',
                    body: JSON.stringify({
                        studentId: elements.selectedStudentId.value,
                        bookId: elements.selectedBookId.value
                    })
                });
                clearLendingForm();
                await refreshAll();
                window.alert('Kitap başarıyla ödünç verildi.');
            } catch (error) {
                window.alert(error.message);
            }
        });

        elements.quickReturnButton.addEventListener('click', () => {
            handleQuickReturn();
        });

        elements.quickReturnInput.addEventListener('keydown', (event) => {
            if (event.key === 'Enter') {
                event.preventDefault();
                handleQuickReturn();
            }
        });

        elements.restoreFile.addEventListener('change', () => {
            elements.backupPreview.classList.add('hidden');
            elements.backupPreviewWarnings.innerHTML = '';
        });

        document.addEventListener('click', (event) => {
            if (!event.target.closest('.search-container')) {
                clearSuggestions(elements.studentSuggestions);
                clearSuggestions(elements.bookSuggestions);
            }
        });

        elements.createBackupButton.addEventListener('click', downloadBackup);
        elements.previewBackupButton.addEventListener('click', previewBackup);
        elements.restoreBackupButton.addEventListener('click', restoreBackup);
        elements.importStudentsButton.addEventListener('click', importStudents);
        elements.deleteAllStudentsButton.addEventListener('click', deleteAllStudents);

        document.querySelectorAll('[data-report]').forEach((button) => {
            button.addEventListener('click', () => downloadReport(button.dataset.report));
        });
    }

    async function init() {
        bindEvents();
        showSection('books');
        await refreshAll();
    }

    init().catch((error) => {
        window.alert(error.message);
    });
})();
