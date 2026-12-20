import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

const storePath = process.env.MUTE_STORE_PATH ?? join(process.cwd(), 'data', 'mutes.json');
let writeQueue = Promise.resolve();

async function readMutes() {
  await mkdir(dirname(storePath), { recursive: true });

  try {
    const records = JSON.parse(await readFile(storePath, 'utf8'));
    if (!records || Array.isArray(records) || typeof records !== 'object') {
      throw new Error('Mute store must contain a JSON object.');
    }
    return records;
  } catch (error) {
    if (error.code === 'ENOENT') return {};
    throw error;
  }
}

async function writeMutes(records) {
  await mkdir(dirname(storePath), { recursive: true });
  const temporaryPath = `${storePath}.${process.pid}.tmp`;
  await writeFile(temporaryPath, JSON.stringify(records, null, 2), 'utf8');
  await rename(temporaryPath, storePath);
}

function withWriteLock(callback) {
  const operation = writeQueue.then(async () => {
    const records = await readMutes();
    const result = await callback(records);
    await writeMutes(records);
    return result;
  });
  writeQueue = operation.then(() => undefined, () => undefined);
  return operation;
}

function recordKey(guildId, userId) {
  return `${guildId}:${userId}`;
}

export async function getMuteRecord(guildId, userId) {
  await writeQueue;
  const records = await readMutes();
  return records[recordKey(guildId, userId)] ?? null;
}

export async function listMuteRecords() {
  await writeQueue;
  const records = await readMutes();
  return Object.values(records);
}

export function saveMuteRecord(record) {
  return withWriteLock((records) => {
    records[recordKey(record.guildId, record.userId)] = record;
    return record;
  });
}

export function deleteMuteRecord(guildId, userId) {
  return withWriteLock((records) => {
    const key = recordKey(guildId, userId);
    const existing = records[key] ?? null;
    delete records[key];
    return existing;
  });
}

