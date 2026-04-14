let currentStudents = []; // Tüm öğrencileri tutacak global değişken

// Öğrenci listesi içe aktarma
async function importStudents() {
    try {
        const fileInput = document.getElementById('studentImport');
        const file = fileInput.files[0];
        
        if (!file) {
            alert('Lütfen bir dosya seçin!');
            return;
        }

        if (!file.name.endsWith('.json')) {
            alert('Lütfen bir JSON dosyası seçin!');
            return;
        }

        const text = await file.text();
        const data = JSON.parse(text);

        if (data.type === 'students' && Array.isArray(data.data.students)) {
            // Mevcut öğrencileri temizle
            await db.clearStore('students');
            
            // Yeni öğrencileri ekle
            for (const student of data.data.students) {
                try {
                    await db.add('students', {
                        id: student.id,
                        number: student.number,
                        name: student.name,
                        class: student.class
                    });
                } catch (error) {
                    console.error(`Öğrenci eklenirken hata: ${student.name}`, error);
                }
            }
            
            alert('Öğrenci listesi başarıyla içe aktarıldı!');
            fileInput.value = ''; // Dosya seçimini temizle
            await updateStudentsList(); // Listeyi güncelle
        } else {
            alert('Geçersiz JSON dosya formatı!');
        }
    } catch (error) {
        console.error('İçe aktarma hatası:', error);
        alert('Öğrenci listesi içe aktarılırken bir hata oluştu!');
    }
}

// Öğrenci ekleme
async function addNewStudent() {
    const student = {
        id: Date.now().toString(),
        number: document.getElementById('studentNumber').value,
        name: document.getElementById('studentName').value,
        class: document.getElementById('studentClass').value
    };

    try {
        await db.add('students', student);
        alert('Öğrenci başarıyla eklendi!');
        document.getElementById('studentForm').reset();
        await updateStudentsList();
    } catch (error) {
        console.error('Öğrenci ekleme hatası:', error);
        if (error.name === 'ConstraintError') {
            alert('Bu öğrenci numarası zaten kullanımda! Lütfen başka bir numara girin.');
        } else {
            alert('Öğrenci eklenirken bir hata oluştu!');
        }
    }
}

// Öğrenci düzenleme
let currentEditingStudent = null;

async function editStudent(student) {
    currentEditingStudent = student;
    
    // Form alanlarını doldur
    document.getElementById('editStudentNumber').value = student.number;
    document.getElementById('editStudentName').value = student.name;
    document.getElementById('editStudentClass').value = student.class;
    
    // Popup'ı aç
    openPopup('editStudentPopup');
}

// Öğrenci düzenleme form handler
document.getElementById('editStudentForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    
    try {
        const updatedStudent = {
            ...currentEditingStudent,
            number: document.getElementById('editStudentNumber').value,
            name: document.getElementById('editStudentName').value,
            class: document.getElementById('editStudentClass').value
        };

        await db.update('students', currentEditingStudent.id, updatedStudent);
        closePopup('editStudentPopup');
        await updateStudentsList();
    } catch (error) {
        console.error('Öğrenci güncelleme hatası:', error);
        alert('Öğrenci güncellenirken bir hata oluştu!');
    }
});

// Öğrenci silme
async function deleteStudent(studentId) {
    if (confirm('Bu öğrenciyi silmek istediğinize emin misiniz?')) {
        try {
            await db.delete('students', studentId);
            alert('Öğrenci başarıyla silindi!');
            await updateStudentsList();
        } catch (error) {
            console.error('Öğrenci silme hatası:', error);
            alert('Öğrenci silinirken bir hata oluştu!');
        }
    }
}

// Öğrenci listesi arama
function filterStudents() {
    const searchText = document.getElementById('studentSearch').value.toLowerCase();
    const filteredStudents = searchText === '' ? currentStudents : currentStudents.filter(student => 
        student.name.toLowerCase().includes(searchText) ||
        student.number.toString().toLowerCase().includes(searchText) ||
        student.class.toLowerCase().includes(searchText)
    );
    displayStudents(filteredStudents);
}

// Öğrencileri görüntüleme
function displayStudents(students) {
    const studentsList = document.getElementById('studentsList');
    studentsList.innerHTML = '';

    const table = document.createElement('table');
    table.className = 'list-table';
    
    const thead = document.createElement('thead');
    thead.innerHTML = `
        <tr>
            <th>Öğrenci No</th>
            <th>Ad Soyad</th>
            <th>Sınıf</th>
            <th>İşlemler</th>
        </tr>
    `;
    table.appendChild(thead);

    const tbody = document.createElement('tbody');
    students.forEach(student => {
        const tr = document.createElement('tr');
        tr.innerHTML = `
            <td>${student.number}</td>
            <td>${student.name}</td>
            <td>${student.class}</td>
            <td>
                <button onclick='editStudent(${JSON.stringify(student)})' class="action-btn edit-btn">Düzenle</button>
                <button onclick="deleteStudent('${student.id}')" class="action-btn delete-btn">Sil</button>
            </td>
        `;
        tbody.appendChild(tr);
    });
    table.appendChild(tbody);
    studentsList.appendChild(table);
}

// Öğrenci listesini güncelleme
async function updateStudentsList() {
    try {
        currentStudents = await db.getAll('students');
        displayStudents(currentStudents);
    } catch (error) {
        console.error('Öğrenci listesi güncelleme hatası:', error);
    }
}

// Sayfa yüklendiğinde
document.addEventListener('DOMContentLoaded', () => {
    updateStudentsList();
    
    // Normal form submit için öğrenci ekleme handler'ı
    const form = document.getElementById('studentForm');
    if (form) {
        form.onsubmit = async (e) => {
            e.preventDefault();
            await addNewStudent();
        };
    }
    
    // Arama kutusu için listener
    const searchInput = document.getElementById('studentSearch');
    if (searchInput) {
        searchInput.addEventListener('input', filterStudents);
    } else {
        console.error('Arama kutusu bulunamadı!');
    }
});