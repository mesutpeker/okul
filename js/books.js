let currentBooks = []; // Tüm kitapları tutacak global değişken

// Popup Yönetimi
function openPopup(popupId) {
    document.getElementById(popupId).classList.add('active');
}

function closePopup(popupId) {
    document.getElementById(popupId).classList.remove('active');
}

// API'den Kitap Bilgisi Çekme (Google Books ve Open Library)
async function fetchFromGoogleBooks(isbn) {
    try {
        const response = await fetch(`https://www.googleapis.com/books/v1/volumes?q=isbn:${isbn}`);
        const data = await response.json();
        if (data.totalItems > 0) {
            const book = data.items[0].volumeInfo;
            return {
                title: book.title || 'Bilinmiyor',
                author: book.authors ? book.authors.join(', ') : 'Bilinmiyor',
                isbn: isbn
            };
        }
        console.warn('Google Books API: Kitap bulunamadı.');
        return null;
    } catch (error) {
        console.error('Google Books API hatası:', error);
        return null;
    }
}

async function fetchFromOpenLibrary(isbn) {
    try {
        const response = await fetch(`https://openlibrary.org/api/books?bibkeys=ISBN:${isbn}&format=json&jscmd=data`);
        const data = await response.json();
        const bookKey = `ISBN:${isbn}`;
        if (data[bookKey]) {
            const book = data[bookKey];
            return {
                title: book.title || 'Bilinmiyor',
                author: book.authors ? book.authors.map(a => a.name).join(', ') : 'Bilinmiyor',
                isbn: isbn
            };
        }
        console.warn('Open Library API: Kitap bulunamadı.');
        return null;
    } catch (error) {
        console.error('Open Library API hatası:', error);
        return null;
    }
}

// Kitap Bilgisi Alma
async function fetchBookInfo(isbn) {
    console.log(`Google Books sorgulanıyor: ${isbn}`);
    let bookInfo = await fetchFromGoogleBooks(isbn);
    if (bookInfo) return bookInfo;

    console.log(`Open Library sorgulanıyor: ${isbn}`);
    bookInfo = await fetchFromOpenLibrary(isbn);
    if (bookInfo) return bookInfo;

    console.warn('Her iki API de kitap bilgisi bulamadı.');
    return null;
}

// Debouncing Mekanizması
let debounceTimer;
function debounceSearchBook() {
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => searchBook(), 500);
}

// Barkod Okuma ve Kitap Arama
async function searchBook() {
    const isbn = document.getElementById('barcodeInput').value.trim();
    if (!isbn) return;

    try {
        // Kitap bilgilerini sıfırla
        document.getElementById('bookTitle').value = '';
        document.getElementById('bookAuthor').value = '';
        document.getElementById('bookISBN').value = isbn;

        // API'lerden kitap bilgisi al
        const bookInfo = await fetchBookInfo(isbn);
        if (bookInfo) {
            document.getElementById('bookTitle').value = bookInfo.title;
            document.getElementById('bookAuthor').value = bookInfo.author;
            document.getElementById('bookISBN').value = bookInfo.isbn;
            document.getElementById('copyCount').focus();
        } else {
            alert('Kitap bilgisi bulunamadı, lütfen elle bilgi girin.');
            document.getElementById('bookTitle').focus();
        }
    } catch (error) {
        console.error('Kitap arama hatası:', error);
        alert('Kitap arama sırasında bir hata oluştu!');
    }
}

// Kitap Ekleme
document.getElementById('bookForm').addEventListener('submit', async (e) => {
    e.preventDefault();

    const isbn = document.getElementById('bookISBN').value;
    const copyCount = parseInt(document.getElementById('copyCount').value) || 1;

    try {
        for (let i = 0; i < copyCount; i++) {
            const book = {
                id: `${isbn}-${await getNextCopyNumber(isbn)}`,
                title: document.getElementById('bookTitle').value,
                author: document.getElementById('bookAuthor').value,
                isbn: isbn,
                status: 'available',
                copyNumber: await getNextCopyNumber(isbn)
            };
            await db.add('books', book);
        }

        document.getElementById('bookForm').reset();
        document.getElementById('barcodeInput').value = '';
        document.getElementById('copyCount').value = '1';
        updateBooksList();
        
        // Barkod giriş alanını aktif yap
        const barcodeInput = document.getElementById('barcodeInput');
        barcodeInput.focus();
    } catch (error) {
        console.error('Kitap ekleme hatası:', error);
        alert('Kitap eklenirken bir hata oluştu!');
    }
});

// Kitap Düzenleme
let currentEditingBook = null;

async function editBook(book) {
    currentEditingBook = book;
    
    // Form alanlarını doldur
    document.getElementById('editBookTitle').value = book.title;
    document.getElementById('editBookAuthor').value = book.author;
    document.getElementById('editBookISBN').value = book.isbn;
    
    // Popup'ı aç
    openPopup('editBookPopup');
}

// Kitap düzenleme form handler
document.getElementById('editBookForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    
    try {
        const updatedBook = {
            ...currentEditingBook,
            title: document.getElementById('editBookTitle').value,
            author: document.getElementById('editBookAuthor').value
        };

        await db.update('books', currentEditingBook.id, updatedBook);
        closePopup('editBookPopup');
        updateBooksList();
    } catch (error) {
        console.error('Kitap güncelleme hatası:', error);
        alert('Kitap güncellenirken bir hata oluştu!');
    }
});

// Kitap Silme
async function deleteBook(bookId) {
    if (confirm('Bu kitabı silmek istediğinize emin misiniz?')) {
        try {
            await db.delete('books', bookId);
            alert('Kitap başarıyla silindi!');
            updateBooksList();
        } catch (error) {
            console.error('Kitap silme hatası:', error);
            alert('Kitap silinirken bir hata oluştu!');
        }
    }
}

// Kitap Listesi Arama
function filterBooks() {
    const searchText = document.getElementById('bookSearch').value.toLowerCase();
    const filteredBooks = searchText === '' ? currentBooks : currentBooks.filter(book => 
        book.title.toLowerCase().includes(searchText) ||
        book.author.toLowerCase().includes(searchText) ||
        book.isbn.toLowerCase().includes(searchText)
    );
    displayBooks(filteredBooks);
}

// Kopya Numarası Yönetimi
async function getNextCopyNumber(isbn) {
    try {
        const books = await db.getAll('books');
        const copies = books.filter(book => book.isbn === isbn);
        return copies.length + 1;
    } catch (error) {
        console.error('Kopya numarası hesaplama hatası:', error);
        return 1;
    }
}

function displayBooks(books) {
    const booksList = document.getElementById('booksList');
    booksList.innerHTML = '';

    const table = document.createElement('table');
    table.className = 'list-table';
    
    // Tablo başlığı
    const thead = document.createElement('thead');
    thead.innerHTML = `
        <tr>
            <th>Kitap Adı</th>
            <th>Yazar</th>
            <th>ISBN</th>
            <th>Kopya No</th>
            <th>Durum</th>
            <th>İşlemler</th>
        </tr>
    `;
    table.appendChild(thead);

    // Tablo içeriği
    const tbody = document.createElement('tbody');
    books.forEach(book => {
        const tr = document.createElement('tr');
        tr.innerHTML = `
            <td>${book.title}</td>
            <td>${book.author}</td>
            <td>${book.isbn}</td>
            <td>${book.copyNumber || '1'}</td>
            <td>${book.status === 'available' ? 'Müsait' : 'Ödünç Verildi'}</td>
            <td>
                <button onclick='editBook(${JSON.stringify(book)})' class="action-btn edit-btn">Düzenle</button>
                <button onclick="deleteBook('${book.id}')" class="action-btn delete-btn">Sil</button>
            </td>
        `;
        tbody.appendChild(tr);
    });
    table.appendChild(tbody);
    booksList.appendChild(table);
}

async function updateBooksList() {
    try {
        currentBooks = await db.getAll('books');
        displayBooks(currentBooks);
    } catch (error) {
        console.error('Kitap listesi güncelleme hatası:', error);
    }
}

// Sayfa yüklendiğinde
document.addEventListener('DOMContentLoaded', () => {
    updateBooksList();
    
    // Arama kutusuna event listener ekle
    const searchInput = document.getElementById('bookSearch');
    if (searchInput) {
        searchInput.addEventListener('input', filterBooks);
    }
});