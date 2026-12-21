import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

const storePath = process.env.REMINDER_STORE_PATH ?? join(process.cwd(), 'data', 'reminders.json');
let writeQueue = Promise.resolve();

async function readReminders() {
  await mkdir(dirname(storePath), { recursive: true });
  try {
    const reminders = JSON.parse(await readFile(storePath, 'utf8'));
    if (!Array.isArray(reminders)) throw new Error('Reminder store must contain a JSON array.');
    return reminders;
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
}

async function writeReminders(reminders) {
  await mkdir(dirname(storePath), { recursive: true });
  const temporaryPath = `${storePath}.${process.pid}.tmp`;
  const content = JSON.stringify(reminders, null, 2);
  await writeFile(temporaryPath, content, 'utf8');
  try {
    await rename(temporaryPath, storePath);
  } catch (error) {
    if (!['EPERM', 'EACCES', 'EEXIST'].includes(error.code)) throw error;
    await writeFile(storePath, content, 'utf8');
  }
}

function updateReminders(callback) {
  const operation = writeQueue.then(async () => {
    const reminders = await readReminders();
    const result = callback(reminders);
    await writeReminders(reminders);
    return result;
  });
  writeQueue = operation.then(() => undefined, () => undefined);
  return operation;
}

export function createReminder({ guildId, channelId, userId, text, dueAt }) {
  return updateReminders((reminders) => {
    const reminder = {
      id: randomUUID(),
      guildId,
      channelId,
      userId,
      text,
      dueAt,
      createdAt: Date.now(),
    };
    reminders.push(reminder);
    return reminder;
  });
}

export async function listReminders() {
  await writeQueue;
  return readReminders();
}

export function deleteReminder(reminderId) {
  return updateReminders((reminders) => {
    const index = reminders.findIndex((reminder) => reminder.id === reminderId);
    if (index === -1) return null;
    return reminders.splice(index, 1)[0];
  });
}

