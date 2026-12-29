import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { timingSafeEqual } from 'node:crypto';
import { join } from 'node:path';

const pagePath = fileURLToPath(new URL('./public/index.html', import.meta.url));
const loopbackHosts = new Set(['127.0.0.1', '::1', 'localhost']);

function isAuthorized(request, token) {
  if (!token) return true;
  const supplied = request.headers.authorization?.replace(/^Bearer\s+/i, '') ?? '';
  const expectedBytes = Buffer.from(token);
  const suppliedBytes = Buffer.from(supplied);
  return expectedBytes.length === suppliedBytes.length && timingSafeEqual(expectedBytes, suppliedBytes);
}

async function readJsonCount(fileName, count) {
  try {
    const parsed = JSON.parse(await readFile(join(process.cwd(), 'data', fileName), 'utf8'));
    return count(parsed);
  } catch (error) {
    if (error.code === 'ENOENT') return 0;
    return null;
  }
}

async function getDataSummary() {
  const [cases, warnings, reminders, autoAds, bumps, adDeletions] = await Promise.all([
    readJsonCount('moderation-cases.json', (value) => Array.isArray(value) ? value.length : 0),
    readJsonCount('ad-warnings.json', (value) => Array.isArray(value) ? value.length : 0),
    readJsonCount('reminders.json', (value) => Array.isArray(value) ? value.length : 0),
    readJsonCount('auto-ads.json', (value) => value && typeof value === 'object' && !Array.isArray(value)
      ? Object.values(value).filter((entry) => entry?.status === 'active').length
      : 0),
    readJsonCount('bumps.json', (value) => Object.keys(value?.users ?? {}).length),
    readJsonCount('ad-deletions.json', (value) => Object.keys(value?.users ?? {}).length),
  ]);
  return { moderationCases: cases, adWarnings: warnings, pendingReminders: reminders, activeAutoAds: autoAds, bumpUsers: bumps, adDeletionUsers: adDeletions };
}

function sendJson(response, statusCode, value) {
  response.writeHead(statusCode, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  response.end(JSON.stringify(value));
}

export function startDashboard(client) {
  const enabled = process.env.DASHBOARD_ENABLED === 'true'
    || (Boolean(process.env.SERVER_PORT) && process.env.DASHBOARD_ENABLED !== 'false');
  if (!enabled) return null;

  const host = process.env.DASHBOARD_HOST || (process.env.SERVER_PORT ? '0.0.0.0' : '127.0.0.1');
  const port = Number(process.env.DASHBOARD_PORT || process.env.SERVER_PORT || '8787');
  const token = process.env.DASHBOARD_TOKEN ?? '';
  if (!loopbackHosts.has(host) && token.length < 32) {
    console.error('Dashboard is disabled: set DASHBOARD_TOKEN to at least 32 characters before exposing it on a public host.');
    return null;
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('DASHBOARD_PORT must be between 1 and 65535.');

  const server = createServer(async (request, response) => {
    const pathname = new URL(request.url ?? '/', `http://${host}`).pathname;
    if (pathname === '/api/status') {
      if (!isAuthorized(request, token)) return sendJson(response, 401, { error: 'Unauthorized' });
      const guilds = [...client.guilds.cache.values()].map((guild) => ({ name: guild.name, memberCount: guild.memberCount }));
      return sendJson(response, 200, {
        connected: client.isReady(),
        botName: client.user?.username ?? null,
        latencyMs: client.ws.ping >= 0 ? client.ws.ping : null,
        uptimeSeconds: Math.floor(process.uptime()),
        guilds,
        commandCount: client.commands?.size ?? 0,
        commands: [...(client.commands?.keys() ?? [])].sort(),
        data: await getDataSummary(),
        checkedAt: new Date().toISOString(),
      });
    }

    if (pathname !== '/' && pathname !== '/index.html') {
      response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
      return response.end('Not found');
    }
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
    response.end(await readFile(pagePath));
  });

  server.listen(port, host, () => console.log(`Dashboard listening at http://${host}:${port}`));
  server.on('error', (error) => console.error('Dashboard server failed:', error));
  return server;
}

