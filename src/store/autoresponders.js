import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

const storePath = process.env.AUTORESPONDER_STORE_PATH ?? join(process.cwd(), 'data', 'autoresponders.json');
let writeQueue = Promise.resolve();
let cachedResponders;

async function getResponders() {
  if (cachedResponders) return cachedResponders;

  await mkdir(dirname(storePath), { recursive: true });
  try {
    const data = JSON.parse(await readFile(storePath, 'utf8'));
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      throw new Error('Autoresponder store must contain a JSON object.');
    }
    cachedResponders = data;
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    cachedResponders = {};
  }

  return cachedResponders;
}

async function persistResponders() {
  await mkdir(dirname(storePath), { recursive: true });
  const temporaryPath = `${storePath}.${process.pid}.tmp`;
  await writeFile(temporaryPath, JSON.stringify(cachedResponders, null, 2), 'utf8');
  try {
    await rename(temporaryPath, storePath);
  } catch (error) {
    if (!['EPERM', 'EACCES', 'EEXIST'].includes(error.code)) throw error;
    await writeFile(storePath, JSON.stringify(cachedResponders, null, 2), 'utf8');
  }
}

function normalizeTrigger(trigger) {
  return trigger.trim().replace(/\s+/g, ' ').toLocaleLowerCase('en-US');
}

function updateResponders(callback) {
  const operation = writeQueue.then(async () => {
    const responders = await getResponders();
    const result = callback(responders);
    await persistResponders();
    return result;
  });
  writeQueue = operation.then(() => undefined, () => undefined);
  return operation;
}

export async function listAutoResponders(guildId) {
  await writeQueue;
  const responders = await getResponders();
  return Object.values(responders[guildId] ?? {})
    .sort((left, right) => left.trigger.localeCompare(right.trigger));
}

export function saveAutoResponder(guildId, trigger, response, creatorId) {
  return updateResponders((responders) => {
    const key = normalizeTrigger(trigger);
    responders[guildId] ??= {};
    responders[guildId][key] = {
      trigger: trigger.trim().replace(/\s+/g, ' '),
      response,
      creatorId,
      createdAt: new Date().toISOString(),
    };
    return responders[guildId][key];
  });
}

export function removeAutoResponder(guildId, trigger) {
  return updateResponders((responders) => {
    const guildResponders = responders[guildId];
    if (!guildResponders) return null;
    const key = normalizeTrigger(trigger);
    const existing = guildResponders[key] ?? null;
    delete guildResponders[key];
    if (Object.keys(guildResponders).length === 0) delete responders[guildId];
    return existing;
  });
}

export async function findAutoResponder(guildId, messageContent) {
  const responders = await listAutoResponders(guildId);
  const content = messageContent.toLocaleLowerCase('en-US');
  return responders
    .filter((entry) => content.includes(normalizeTrigger(entry.trigger)))
    .sort((left, right) => normalizeTrigger(right.trigger).length - normalizeTrigger(left.trigger).length)[0] ?? null;
}

