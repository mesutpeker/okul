class Database {
    constructor() {
        this.dbName = 'libraryDB';
        this.dbVersion = 1;
        this.db = null;
        this.init();
    }

    async init() {
        if (this.db) return;

        return new Promise((resolve, reject) => {
            const request = indexedDB.open(this.dbName, this.dbVersion);

            request.onerror = (event) => {
                console.error('Veritabanı hatası:', event.target.error);
                reject(event.target.error);
            };

            request.onsuccess = (event) => {
                this.db = event.target.result;
                resolve();
            };

            request.onupgradeneeded = (event) => {
                const db = event.target.result;

                // Kitaplar store
                if (!db.objectStoreNames.contains('books')) {
                    const booksStore = db.createObjectStore('books', { keyPath: 'id' });
                    booksStore.createIndex('isbn', 'isbn', { unique: false });
                    booksStore.createIndex('title', 'title', { unique: false });
                    booksStore.createIndex('copyNumber', 'copyNumber', { unique: false });
                }

                // Öğrenciler store
                if (!db.objectStoreNames.contains('students')) {
                    const studentsStore = db.createObjectStore('students', { keyPath: 'id' });
                    studentsStore.createIndex('number', 'number', { unique: true });
                    studentsStore.createIndex('name', 'name', { unique: false });
                }

                // Ödünç işlemleri store
                if (!db.objectStoreNames.contains('lendings')) {
                    const lendingsStore = db.createObjectStore('lendings', { keyPath: 'id' });
                    lendingsStore.createIndex('studentId', 'studentId', { unique: false });
                    lendingsStore.createIndex('bookId', 'bookId', { unique: false });
                    lendingsStore.createIndex('status', 'status', { unique: false });
                }
            };
        });
    }

    async add(storeName, data) {
        await this.init();
        return new Promise((resolve, reject) => {
            const transaction = this.db.transaction([storeName], 'readwrite');
            const store = transaction.objectStore(storeName);
            const request = store.add(data);

            request.onerror = (event) => {
                console.error('Ekleme hatası:', event.target.error);
                reject(event.target.error);
            };

            request.onsuccess = () => resolve(request.result);
        });
    }

    async get(storeName, key) {
        await this.init();
        return new Promise((resolve, reject) => {
            const transaction = this.db.transaction([storeName], 'readonly');
            const store = transaction.objectStore(storeName);
            const request = store.get(key);

            request.onerror = (event) => {
                console.error('Okuma hatası:', event.target.error);
                reject(event.target.error);
            };

            request.onsuccess = () => resolve(request.result);
        });
    }

    async update(storeName, key, data) {
        await this.init();
        return new Promise((resolve, reject) => {
            const transaction = this.db.transaction([storeName], 'readwrite');
            const store = transaction.objectStore(storeName);
            
            // Veriyi almayı dene
            const getRequest = store.get(key);
            
            getRequest.onerror = () => {
                reject(new Error('Veri bulunamadı'));
            };
            
            getRequest.onsuccess = () => {
                const existingData = getRequest.result;
                if (!existingData) {
                    reject(new Error('Güncellenecek veri bulunamadı'));
                    return;
                }

                // Mevcut veriyi yeni veri ile birleştir, id'yi koru
                const updatedData = { ...data, id: key };
                
                // Güncelleme isteği
                const updateRequest = store.put(updatedData);
                
                updateRequest.onerror = (event) => {
                    console.error('Güncelleme hatası:', event.target.error);
                    reject(event.target.error);
                };
                
                updateRequest.onsuccess = () => resolve(updateRequest.result);
            };
        });
    }

    async getAll(storeName) {
        await this.init();
        return new Promise((resolve, reject) => {
            const transaction = this.db.transaction([storeName], 'readonly');
            const store = transaction.objectStore(storeName);
            const request = store.getAll();

            request.onerror = (event) => {
                console.error('Okuma hatası:', event.target.error);
                reject(event.target.error);
            };

            request.onsuccess = () => resolve(request.result);
        });
    }

    async delete(storeName, key) {
        await this.init();
        return new Promise((resolve, reject) => {
            const transaction = this.db.transaction([storeName], 'readwrite');
            const store = transaction.objectStore(storeName);
            const request = store.delete(key);

            request.onerror = (event) => {
                console.error('Silme hatası:', event.target.error);
                reject(event.target.error);
            };

            request.onsuccess = () => resolve();
        });
    }

    async clearStore(storeName) {
        await this.init();
        return new Promise((resolve, reject) => {
            const transaction = this.db.transaction([storeName], 'readwrite');
            const store = transaction.objectStore(storeName);
            const request = store.clear();

            request.onerror = (event) => {
                console.error('Temizleme hatası:', event.target.error);
                reject(event.target.error);
            };

            request.onsuccess = () => resolve();
        });
    }
}

const db = new Database();