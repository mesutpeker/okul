// Sayfa yüklendiğinde çalışacak kodlar
document.addEventListener('DOMContentLoaded', function() {
    // Kitap arama için listener
    const bookSearchInput = document.getElementById('lendingBook');
    if (bookSearchInput) {
        bookSearchInput.addEventListener('input', function(e) {
            searchBooks(e.target.value);
        });
    }

    // Öğrenci arama için listener
    const studentSearchInput = document.getElementById('lendingStudent');
    if (studentSearchInput) {
        studentSearchInput.addEventListener('input', function(e) {
            searchStudents(e.target.value);
        });
    }

    // İlk yüklemede ödünç listesini güncelle
    updateLendingsList();
});

// Ödünç Verme İşlemi
async function lendBook() {
    const studentId = document.getElementById('selectedStudentId').value;
    const bookId = document.getElementById('selectedBookIsbn').value;

    if (!studentId || !bookId) {
        alert('Lütfen öğrenci ve kitap seçiniz!');
        return;
    }

    try {
        const student = await db.get('students', studentId);
        const book = await db.get('books', bookId);

        if (!student) {
            alert('Seçilen öğrenci bulunamadı!');
            return;
        }
        if (!book) {
            alert('Seçilen kitap bulunamadı!');
            return;
        }

        if (book.status !== 'available') {
            alert('Bu kitap şu anda ödünç verilemez!');
            return;
        }

        // Ödünç işlemini başlat
        const lendDate = new Date();
        const dueDate = new Date();
        dueDate.setDate(lendDate.getDate() + 15); // 15 gün süre

        const lending = {
            id: `${bookId}-${studentId}-${lendDate.getTime()}`,
            studentId,
            bookId,
            lendDate: lendDate.toISOString(),
            dueDate: dueDate.toISOString(),
            status: 'borrowed'
        };

        // Önce ödünç kaydını ekle
        await db.add('lendings', lending);

        // Sonra kitabın durumunu güncelle
        await db.update('books', bookId, {
            ...book,
            status: 'borrowed'
        });

        alert('Kitap başarıyla ödünç verildi!');
        clearLendingForm();
        await updateBooksList();
        await updateLendingsList();
    } catch (error) {
        console.error('Ödünç verme hatası:', error);
        alert('Ödünç verme işlemi sırasında bir hata oluştu!');
    }
}

// İade Alma İşlemi
async function returnBook(lendingId, bookId) {
    try {
        const book = await db.get('books', bookId);
        if (!book) {
            alert('Kitap bulunamadı!');
            return;
        }

        const lending = await db.get('lendings', lendingId);
        if (!lending) {
            alert('Ödünç kaydı bulunamadı!');
            return;
        }

        // Ödünç kaydını güncelle
        await db.update('lendings', lendingId, {
            ...lending,
            status: 'returned',
            returnDate: new Date().toISOString()
        });

        // Kitap durumunu güncelle
        await db.update('books', bookId, {
            ...book,
            status: 'available'
        });

        alert('Kitap başarıyla iade alındı!');
        await updateBooksList();
        await updateLendingsList();
    } catch (error) {
        console.error('İade alma hatası:', error);
        alert('İade alma işlemi sırasında bir hata oluştu!');
    }
}

// Ödünç Formunu Temizleme
function clearLendingForm() {
    document.getElementById('lendingStudent').value = '';
    document.getElementById('lendingBook').value = '';
    document.getElementById('selectedStudentId').value = '';
    document.getElementById('selectedBookIsbn').value = '';
    document.getElementById('studentSuggestions').innerHTML = '';
    document.getElementById('bookSuggestions').innerHTML = '';
}

// Öğrenci Arama
async function searchStudents(query) {
    if (!query) {
        document.getElementById('studentSuggestions').innerHTML = '';
        return;
    }

    try {
        const students = await db.getAll('students');
        console.log('Tüm öğrenciler:', students); // Debug için

        const matches = students.filter(student =>
            (student.name && student.name.toLowerCase().includes(query.toLowerCase())) ||
            (student.number && student.number.toString().includes(query))
        );

        console.log('Eşleşen öğrenciler:', matches); // Debug için

        const suggestions = document.getElementById('studentSuggestions');
        suggestions.innerHTML = '';

        matches.forEach(student => {
            const div = document.createElement('div');
            div.className = 'suggestion-item';
            div.textContent = `${student.name} (${student.number || 'No bilgisi yok'})`;
            div.onclick = () => {
                document.getElementById('lendingStudent').value = student.name;
                document.getElementById('selectedStudentId').value = student.id;
                suggestions.innerHTML = '';
            };
            suggestions.appendChild(div);
        });
    } catch (error) {
        console.error('Öğrenci arama hatası:', error);
        console.log('Hata detayı:', error);
    }
}

// Kitap Arama
async function searchBooks(query) {
    if (!query) {
        document.getElementById('bookSuggestions').innerHTML = '';
        return;
    }

    try {
        const books = await db.getAll('books');
        console.log('Tüm kitaplar:', books); // Debug için

        const matches = books.filter(book => {
            // Kitap başlığında arama (büyük-küçük harf duyarsız)
            const titleMatch = book.title && book.title.toLowerCase().includes(query.toLowerCase());
            
            // Kopya numarasında arama (varsa ve string ise)
            let copyNumberMatch = false;
            if (book.copyNumber) {
                // copyNumber'ı string'e çevirelim (number olabilir)
                const copyStr = String(book.copyNumber);
                copyNumberMatch = copyStr.includes(query);
            }
            
            return titleMatch || copyNumberMatch;
        });

        console.log('Eşleşen kitaplar:', matches); // Debug için

        const suggestions = document.getElementById('bookSuggestions');
        suggestions.innerHTML = '';

        matches.forEach(book => {
            const div = document.createElement('div');
            div.className = 'suggestion-item';
            
            // Kopya numarası varsa göster, yoksa sadece kitap adını göster
            const displayText = book.copyNumber 
                ? `${book.title} (Kopya No: ${book.copyNumber})` 
                : book.title;
            
            div.textContent = displayText;
            
            div.onclick = () => {
                document.getElementById('lendingBook').value = book.title;
                document.getElementById('selectedBookIsbn').value = book.id;
                suggestions.innerHTML = '';
            };
            suggestions.appendChild(div);
        });
    } catch (error) {
        console.error('Kitap arama hatası:', error);
        console.log('Hata detayı:', error);
    }
}

// Ödünç Listeleme
async function displayLendings(lendings) {
    const lendingsList = document.getElementById('lendingsList');
    lendingsList.innerHTML = '';

    const table = document.createElement('table');
    table.className = 'list-table';

    const thead = document.createElement('thead');
    thead.innerHTML = `
        <tr>
            <th>Kitap</th>
            <th>Öğrenci</th>
            <th>Ödünç Tarihi</th>
            <th>İade Tarihi</th>
            <th>Durum</th>
            <th>İşlem</th>
        </tr>
    `;
    table.appendChild(thead);

    const tbody = document.createElement('tbody');

    // Sıralama: Önce iade tarihi geçmişler, sonra ödünç verilmişler
    const now = new Date();
    const sortedLendings = lendings.sort((a, b) => {
        const aDueDate = new Date(a.dueDate);
        const bDueDate = new Date(b.dueDate);

        if (a.status === 'borrowed' && b.status === 'borrowed') {
            if (aDueDate < now && bDueDate < now) return aDueDate - bDueDate;
            if (aDueDate < now) return -1;
            if (bDueDate < now) return 1;
            return aDueDate - bDueDate;
        }
        if (a.status === 'borrowed') return -1;
        if (b.status === 'borrowed') return 1;

        return 0;
    });

    for (const lending of sortedLendings) {
        const student = await db.get('students', lending.studentId);
        const book = await db.get('books', lending.bookId);

        const lendDate = new Date(lending.lendDate);
        const dueDate = new Date(lending.dueDate);
        const isOverdue = dueDate < now && lending.status === 'borrowed';

        const tr = document.createElement('tr');
        if (isOverdue) {
            tr.classList.add('overdue');
        }

        tr.innerHTML = `
            <td>${book?.title || 'Bilinmiyor'}</td>
            <td>${student?.name || 'Bilinmiyor'} ${student ? `(${student.number})` : ''}</td>
            <td>${lendDate.toLocaleDateString('tr-TR')}</td>
            <td>${dueDate.toLocaleDateString('tr-TR')}</td>
            <td>${lending.status === 'borrowed' ? 'Ödünç Verildi' : 'İade Edildi'}</td>
            <td>
                ${lending.status === 'borrowed' 
                    ? `<button onclick="returnBook('${lending.id}', '${book.id}')" class="action-btn">İade Al</button>`
                    : `<span>${new Date(lending.returnDate).toLocaleDateString('tr-TR')}</span>`
                }
            </td>
        `;
        tbody.appendChild(tr);
    }

    table.appendChild(tbody);
    lendingsList.appendChild(table);
}

// Ödünç Listesini Güncelleme
async function updateLendingsList() {
    try {
        const searchQuery = document.getElementById('searchLendings').value.toLowerCase();
        const lendings = await db.getAll('lendings');
        
        if (searchQuery) {
            // Arama yapılıyorsa, filtreleme uygula
            const filteredLendings = [];
            
            for (const lending of lendings) {
                const student = await db.get('students', lending.studentId);
                const book = await db.get('books', lending.bookId);
                
                const matchesSearch = 
                    (student?.name || '').toLowerCase().includes(searchQuery) ||
                    (student?.number || '').toString().toLowerCase().includes(searchQuery) ||
                    (book?.title || '').toLowerCase().includes(searchQuery) ||
                    (lending.status || '').toLowerCase().includes(searchQuery);
                
                if (matchesSearch) {
                    filteredLendings.push(lending);
                }
            }
            
            await displayLendings(filteredLendings);
        } else {
            // Arama yoksa tüm kayıtları göster
            await displayLendings(lendings);
        }
    } catch (error) {
        console.error('Ödünç listesi güncelleme hatası:', error);
    }
}