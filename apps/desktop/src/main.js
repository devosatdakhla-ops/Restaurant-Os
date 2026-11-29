import { spawn } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';

import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron';

import {
  createVerifiedBackup,
  restoreVerifiedBackup,
} from './backup-service.js';
const log = {
  info: (...args) => console.log(...args),
  warn: (...args) => console.warn(...args),
  error: (...args) => console.error(...args),
};

let mainWindow = null;
let apiProcess = null;
let apiPort = 8080;
let restarting = false;
let scheduledBackupTimer = null;
app.isQuitting = false;

app.setName('Restaurant OS');
app.setPath('userData', join(app.getPath('appData'), 'Restaurant OS'));

const gotInstanceLock = app.requestSingleInstanceLock();
if (!gotInstanceLock) {
  app.quit();
}

app.on('second-instance', () => {
  if (mainWindow !== null) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  }
});

function isPackagedResource(relativePath) {
  return join(process.resourcesPath, relativePath);
}

async function waitForApi(url, timeoutMs = 30_000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      const response = await fetch(`${url}/api/v1/health`);
      if (response.ok) return;
    } catch {
      // Retry until the Nest process has migrated and opened the port.
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`Restaurant OS API did not become ready on ${url}`);
}

async function startApi() {
  const dataDir = join(app.getPath('userData'), 'data');
  await mkdir(dataDir, { recursive: true });

  const packaged = app.isPackaged;
  const apiEntry = packaged
    ? isPackagedResource('api/main.js')
    : join(app.getAppPath(), '..', 'api', 'dist', 'main.js');
  const webDist = packaged
    ? isPackagedResource('web')
    : join(app.getAppPath(), '..', 'web', 'dist');
  const nodeModules = packaged
    ? isPackagedResource('node_modules')
    : join(app.getAppPath(), '..', '..', 'node_modules');

  const env = {
    ...process.env,
    DATABASE_URL: '',
    PORT: String(apiPort),
    DATA_DIR: dataDir,
    WEB_DIST: webDist,
    NODE_PATH: nodeModules,
    ELECTRON_RUN_AS_NODE: '1',
  };

  apiProcess = spawn(process.execPath, [apiEntry], {
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  apiProcess.stdout?.on('data', (chunk) =>
    log.info(`[api] ${chunk.toString().trim()}`),
  );
  apiProcess.stderr?.on('data', (chunk) =>
    log.error(`[api] ${chunk.toString().trim()}`),
  );
  apiProcess.on('exit', (code, signal) => {
    log.warn(
      `Restaurant OS API exited: code=${code ?? '-'} signal=${signal ?? '-'}`,
    );
    apiProcess = null;
    if (!app.isQuitting && !restarting) {
      void recoverApi();
    }
  });

  await waitForApi(`http://127.0.0.1:${apiPort}`);
  return `http://127.0.0.1:${apiPort}`;
}

async function stopApi() {
  if (apiProcess === null) return;
  restarting = true;
  await new Promise((resolve) => {
    apiProcess.once('exit', resolve);
    apiProcess.kill('SIGTERM');
    setTimeout(resolve, 5_000);
  });
  apiProcess = null;
  restarting = false;
}

async function recoverApi() {
  if (restarting) return;
  restarting = true;
  try {
    const url = await startApi();
    if (mainWindow !== null && !mainWindow.isDestroyed()) {
      await mainWindow.loadURL(url);
    }
  } catch (error) {
    log.error(error);
  } finally {
    restarting = false;
  }
}

async function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 1024,
    minHeight: 680,
    title: 'Restaurant OS',
    webPreferences: {
      preload: join(app.getAppPath(), 'src', 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('http://127.0.0.1:')) shell.openExternal(url);
    return { action: 'deny' };
  });

  try {
    const url = await startApi();
    await mainWindow.loadURL(url);
  } catch (error) {
    log.error(error);
    await dialog.showMessageBox(mainWindow, {
      type: 'error',
      title: 'Restaurant OS could not start',
      message: error instanceof Error ? error.message : 'Unknown startup error',
    });
  }
  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

async function backupData() {
  await stopApi();
  const dataDir = join(app.getPath('userData'), 'data');
  const result = await dialog.showSaveDialog(mainWindow, {
    title: 'Save Restaurant OS backup',
    defaultPath: join(
      app.getPath('documents'),
      `restaurant-os-${new Date().toISOString().replace(/[:.]/g, '-')}`,
    ),
  });
  if (result.canceled || result.filePath === undefined) {
    await startApi();
    if (mainWindow !== null)
      await mainWindow.loadURL(`http://127.0.0.1:${apiPort}`);
    return;
  }

  try {
    await mkdir(result.filePath, { recursive: true });
    const resultDir = await createVerifiedBackup({
      dataDir,
      backupsDir: result.filePath,
      retention: 7,
      label: 'manual',
    });
    await startApi();
    if (mainWindow !== null)
      await mainWindow.loadURL(`http://127.0.0.1:${apiPort}`);
    return resultDir;
  } catch (error) {
    await startApi();
    throw error;
  }
}

async function restoreData() {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: 'Select Restaurant OS backup',
    properties: ['openDirectory'],
  });
  if (result.canceled || result.filePaths[0] === undefined) return;

  const confirmation = await dialog.showMessageBox(mainWindow, {
    type: 'warning',
    buttons: ['Restore', 'Cancel'],
    defaultId: 1,
    cancelId: 1,
    title: 'Restore backup',
    message: 'Restoring replaces all current local restaurant data.',
  });
  if (confirmation.response !== 0) return;

  await stopApi();
  const dataDir = join(app.getPath('userData'), 'data');
  await restoreVerifiedBackup({ backupDir: result.filePaths[0], dataDir });
  await startApi();
  if (mainWindow !== null)
    await mainWindow.loadURL(`http://127.0.0.1:${apiPort}`);
  return dataDir;
}

async function runScheduledBackup() {
  if (restarting || app.isQuitting) return;
  await stopApi();
  try {
    const dataDir = join(app.getPath('userData'), 'data');
    await createVerifiedBackup({
      dataDir,
      backupsDir: join(app.getPath('userData'), 'backups'),
      retention: 7,
      label: 'scheduled',
    });
  } finally {
    await startApi();
  }
}

function startScheduledBackups() {
  if (scheduledBackupTimer !== null) return;
  scheduledBackupTimer = setInterval(
    () => {
      void runScheduledBackup();
    },
    24 * 60 * 60 * 1000,
  );
  setTimeout(() => void runScheduledBackup(), 60_000);
}

ipcMain.handle('desktop:backup', backupData);
ipcMain.handle('desktop:restore', restoreData);
ipcMain.handle('desktop:backup-now', runScheduledBackup);
ipcMain.handle('desktop:set-autostart', (_event, enabled) => {
  if (!app.isPackaged) return false;
  app.setLoginItemSettings({
    openAtLogin: Boolean(enabled),
    openAsHidden: true,
  });
  return Boolean(enabled);
});
ipcMain.handle('desktop:status', () => ({
  apiPort,
  dataDir: join(app.getPath('userData'), 'data'),
  version: app.getVersion(),
}));

app.on('before-quit', () => {
  app.isQuitting = true;
  if (scheduledBackupTimer !== null) {
    clearInterval(scheduledBackupTimer);
    scheduledBackupTimer = null;
  }
  void stopApi();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) void createWindow();
});

if (gotInstanceLock) {
  app.whenReady().then(async () => {
    await createWindow();
    startScheduledBackups();
    if (!app.isPackaged) {
      log.info('Desktop app is running in development mode');
    }
  });
}
