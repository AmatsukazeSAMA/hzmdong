'use strict';

const fs = require('fs');
const path = require('path');

const VALID_STAGES = new Set(['start', 'name', 'live', 'gone']);
const SAVE_FILE = 'room.json';
const BACKUP_FILE = 'room.json.bak';
const TEMP_FILE = 'room.json.tmp';
const BACKUP_TEMP_FILE = 'room.json.bak.tmp';

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function validateSave(obj) {
  if (!isPlainObject(obj)) {
    return { valid: false, reason: '存档内容不是有效的 JSON 对象。' };
  }
  if (typeof obj.stage !== 'string' || !VALID_STAGES.has(obj.stage)) {
    return { valid: false, reason: '存档缺少有效的 stage 状态。' };
  }
  if (!isPlainObject(obj.layout)) {
    return { valid: false, reason: '存档缺少有效的 layout 字段。' };
  }
  if (!Number.isInteger(obj.hue) || obj.hue < 0 || obj.hue > 15) {
    return { valid: false, reason: '存档颜色 hue 超出有效范围（0–15）。' };
  }
  return { valid: true };
}

function shouldSkipStaleWrite(prior, next) {
  if (!prior) return false;
  const priorGen = Number.isInteger(prior.generation) ? prior.generation : 0;
  const nextGen = Number.isInteger(next.generation) ? next.generation : 0;
  if (priorGen > nextGen) return true;
  if (priorGen === nextGen && prior.stage === 'gone' && next.stage !== 'gone') return true;
  return false;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function renameWithRetry(src, dest, retries = 5) {
  let lastErr;
  for (let i = 0; i <= retries; i++) {
    try {
      await fs.promises.rename(src, dest);
      return;
    } catch (err) {
      lastErr = err;
      if ((err.code === 'EPERM' || err.code === 'EBUSY' || err.code === 'EACCES') && i < retries) {
        await sleep(30 * (i + 1));
        continue;
      }
      throw err;
    }
  }
  throw lastErr;
}

async function writeAtomicFile(targetPath, tempPath, content) {
  let handle;
  try {
    handle = await fs.promises.open(tempPath, 'w');
    await handle.writeFile(content, 'utf8');
    await handle.sync();
  } finally {
    if (handle) {
      try {
        await handle.close();
      } catch {
        // Ignore close errors after write failure.
      }
    }
  }
  await renameWithRetry(tempPath, targetPath);
}

async function readAndValidateFile(filePath) {
  let raw;
  try {
    raw = await fs.promises.readFile(filePath, 'utf8');
  } catch (err) {
    if (err && err.code === 'ENOENT') {
      return { exists: false };
    }
    return { exists: true, ioError: err };
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    return { exists: true, parseError: err };
  }
  const check = validateSave(parsed);
  if (!check.valid) {
    return { exists: true, invalidReason: check.reason };
  }
  return { exists: true, valid: true, data: parsed, raw };
}

function formatTimestamp(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return (
    date.getFullYear() +
    pad(date.getMonth() + 1) +
    pad(date.getDate()) +
    '-' +
    pad(date.getHours()) +
    pad(date.getMinutes()) +
    pad(date.getSeconds())
  );
}

function createSaveStore(saveDir) {
  const savePath = path.join(saveDir, SAVE_FILE);
  const backupPath = path.join(saveDir, BACKUP_FILE);
  const tempPath = path.join(saveDir, TEMP_FILE);
  const backupTempPath = path.join(saveDir, BACKUP_TEMP_FILE);

  let writeChain = Promise.resolve();
  let lastValid = null;
  let writeBlocked = false;

  async function inspectBackup() {
    const res = await readAndValidateFile(backupPath);
    return res.valid ? res : null;
  }

  async function load() {
    const mainRes = await readAndValidateFile(savePath);
    const validBackup = await inspectBackup();
    const hasBackup = !!validBackup;

    if (!mainRes.exists) {
      if (hasBackup) {
        writeBlocked = true;
        lastValid = null;
        return {
          status: 'corrupt',
          reason: '主存档文件缺失，但检测到最近一次有效备份，可选择恢复。',
          hasBackup: true,
          savePath,
          backupPath,
          saveDir
        };
      }
      writeBlocked = false;
      lastValid = null;
      return {
        status: 'first-run',
        data: null,
        hasBackup: false,
        savePath,
        backupPath,
        saveDir
      };
    }

    if (mainRes.ioError) {
      writeBlocked = true;
      lastValid = null;
      return {
        status: 'read-error',
        reason: `无法读取存档文件（${mainRes.ioError.code || 'IO_ERROR'}）：${mainRes.ioError.message}`,
        hasBackup,
        savePath,
        backupPath,
        saveDir
      };
    }

    if (mainRes.parseError) {
      writeBlocked = true;
      lastValid = null;
      return {
        status: 'corrupt',
        reason: `存档 JSON 损坏：${mainRes.parseError.message}`,
        hasBackup,
        savePath,
        backupPath,
        saveDir
      };
    }

    if (mainRes.invalidReason) {
      writeBlocked = true;
      lastValid = null;
      return {
        status: 'corrupt',
        reason: mainRes.invalidReason,
        hasBackup,
        savePath,
        backupPath,
        saveDir
      };
    }

    writeBlocked = false;
    lastValid = structuredClone(mainRes.data);
    return {
      status: 'ok',
      data: mainRes.data,
      hasBackup,
      savePath,
      backupPath,
      saveDir
    };
  }

  function write(nextObj) {
    const task = async () => {
      if (writeBlocked) {
        return {
          ok: false,
          blocked: true,
          error: '当前处于损坏存档保护状态，已阻止覆盖原档。'
        };
      }

      const check = validateSave(nextObj);
      if (!check.valid) {
        return { ok: false, error: check.reason };
      }

      if (shouldSkipStaleWrite(lastValid, nextObj)) {
        return { ok: true, skipped: true };
      }

      const json = JSON.stringify(nextObj);
      try {
        await fs.promises.mkdir(saveDir, { recursive: true });

        // Keep last valid file as backup before replacing room.json.
        if (lastValid) {
          try {
            const existing = await readAndValidateFile(savePath);
            if (existing.valid) {
              await writeAtomicFile(backupPath, backupTempPath, existing.raw);
            }
          } catch {
            // Backup failure must not block primary save unless primary also fails.
          }
        }

        await writeAtomicFile(savePath, tempPath, json);
        lastValid = structuredClone(nextObj);
        return { ok: true };
      } catch (err) {
        try {
          await fs.promises.unlink(tempPath);
        } catch {
          // Ignore cleanup errors.
        }
        return {
          ok: false,
          error: `存档写入失败（${err.code || 'WRITE_ERROR'}）：${err.message}`
        };
      }
    };

    const nextPromise = writeChain.then(task, task);
    writeChain = nextPromise.catch(() => {});
    return nextPromise;
  }

  async function archiveCorruptMain() {
    try {
      await fs.promises.access(savePath);
    } catch {
      return null;
    }
    const archivedPath = path.join(saveDir, `room.corrupt-${formatTimestamp()}.json`);
    await renameWithRetry(savePath, archivedPath);
    return archivedPath;
  }

  async function recoverFromBackup() {
    await writeChain;
    const validBackup = await inspectBackup();
    if (!validBackup) {
      return { ok: false, error: '没有找到可用的有效备份文件。' };
    }
    try {
      await fs.promises.mkdir(saveDir, { recursive: true });
      const archivedPath = await archiveCorruptMain();
      await writeAtomicFile(savePath, tempPath, validBackup.raw);
      writeBlocked = false;
      lastValid = structuredClone(validBackup.data);
      return { ok: true, data: validBackup.data, archivedPath };
    } catch (err) {
      return { ok: false, error: `恢复备份失败：${err.message}` };
    }
  }

  async function resetCorruptSave() {
    await writeChain;
    try {
      await fs.promises.mkdir(saveDir, { recursive: true });
      const archivedPath = await archiveCorruptMain();
      writeBlocked = false;
      lastValid = null;
      return { ok: true, archivedPath };
    } catch (err) {
      return { ok: false, error: `归档损坏存档失败：${err.message}` };
    }
  }

  async function flush() {
    await writeChain;
  }

  return {
    saveDir,
    savePath,
    backupPath,
    load,
    write,
    recoverFromBackup,
    resetCorruptSave,
    flush,
    isBlocked: () => writeBlocked
  };
}

module.exports = {
  createSaveStore,
  validateSave,
  shouldSkipStaleWrite
};
