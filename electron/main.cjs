const { app, BrowserWindow, dialog } = require('electron');
const { spawn } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');

let mainWindow = null;
let serverProcess = null;
let isQuitting = false;

const SERVER_PORT = process.env.PORT || '3000';

function getServerUrl() {
    return `http://127.0.0.1:${SERVER_PORT}`;
}

function getServerEntry() {
    return path.join(app.getAppPath(), 'server.js');
}

function ensureAppDataDir() {
    const dataDir = path.join(app.getPath('userData'), 'data');
    fs.mkdirSync(dataDir, { recursive: true });
    return dataDir;
}

function startServer() {
    if (serverProcess) {
        return;
    }

    const serverEntry = getServerEntry();
    const appDataDir = ensureAppDataDir();

    serverProcess = spawn(process.execPath, [serverEntry], {
        env: {
            ...process.env,
            ELECTRON_RUN_AS_NODE: '1',
            NO_OPEN_BROWSER: '1',
            PORT: SERVER_PORT,
            APP_DATA_DIR: appDataDir
        },
        stdio: 'pipe'
    });

    serverProcess.stdout.on('data', (chunk) => {
        process.stdout.write(String(chunk));
    });

    serverProcess.stderr.on('data', (chunk) => {
        process.stderr.write(String(chunk));
    });

    serverProcess.on('exit', (code) => {
        serverProcess = null;
        if (!isQuitting) {
            dialog.showErrorBox(
                'Sunucu Durdu',
                `Yerel sunucu beklenmedik şekilde kapandı. Çıkış kodu: ${code ?? 'bilinmiyor'}`
            );
            app.quit();
        }
    });
}

async function waitForServer(maxAttempts = 60) {
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
        try {
            const response = await fetch(`${getServerUrl()}/api/health`);
            if (response.ok) {
                return;
            }
        } catch (_error) {}

        await new Promise((resolve) => setTimeout(resolve, 500));
    }

    throw new Error('Yerel sunucu zamanında başlatılamadı.');
}

async function createWindow() {
    startServer();
    await waitForServer();

    mainWindow = new BrowserWindow({
        width: 1400,
        height: 920,
        minWidth: 1100,
        minHeight: 760,
        autoHideMenuBar: true,
        title: 'Okul Kutuphane Sistemi'
    });

    await mainWindow.loadURL(getServerUrl());

    mainWindow.on('closed', () => {
        mainWindow = null;
    });
}

function stopServer() {
    if (!serverProcess) {
        return;
    }

    serverProcess.kill();
    serverProcess = null;
}

app.whenReady().then(async () => {
    try {
        await createWindow();
    } catch (error) {
        dialog.showErrorBox('Baslatma Hatasi', error.message);
        app.quit();
    }
});

app.on('before-quit', () => {
    isQuitting = true;
    stopServer();
});

app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
        app.quit();
    }
});

app.on('activate', async () => {
    if (BrowserWindow.getAllWindows().length === 0) {
        await createWindow();
    }
});
