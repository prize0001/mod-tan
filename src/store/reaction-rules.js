import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

const storePath = process.env.REACTION_RULE_STORE_PATH ?? join(process.cwd(), 'data', 'reaction-rules.json');
let writeQueue = Promise.resolve();
let cachedRules;

async function getRules() {
  if (cachedRules) return cachedRules;

  await mkdir(dirname(storePath), { recursive: true });
  try {
    const data = JSON.parse(await readFile(storePath, 'utf8'));
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      throw new Error('Reaction-rule store must contain a JSON object.');
    }
    cachedRules = data;
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    cachedRules = {};
  }

  return cachedRules;
}

async function persistRules() {
  await mkdir(dirname(storePath), { recursive: true });
  const temporaryPath = `${storePath}.${process.pid}.tmp`;
  await writeFile(temporaryPath, JSON.stringify(cachedRules, null, 2), 'utf8');
  try {
    await rename(temporaryPath, storePath);
  } catch (error) {
    if (!['EPERM', 'EACCES', 'EEXIST'].includes(error.code)) throw error;
    await writeFile(storePath, JSON.stringify(cachedRules, null, 2), 'utf8');
  }
}

function updateRules(callback) {
  const operation = writeQueue.then(async () => {
    const rules = await getRules();
    const result = callback(rules);
    await persistRules();
    return result;
  });
  writeQueue = operation.then(() => undefined, () => undefined);
  return operation;
}

export async function getReactionRule(guildId, userId) {
  await writeQueue;
  const rules = await getRules();
  return rules[guildId]?.[userId] ?? null;
}

export function saveReactionRule(guildId, userId, emoji) {
  return updateRules((rules) => {
    rules[guildId] ??= {};
    rules[guildId][userId] = emoji;
    return emoji;
  });
}

export function removeReactionRule(guildId, userId) {
  return updateRules((rules) => {
    const existing = rules[guildId]?.[userId] ?? null;
    if (rules[guildId]) {
      delete rules[guildId][userId];
      if (Object.keys(rules[guildId]).length === 0) delete rules[guildId];
    }
    return existing;
  });
}

