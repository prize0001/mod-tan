import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { join } from 'node:path';

const pagePath = fileURLToPath(new URL('./public/index.html', import.meta.url));
const logoPath = fileURLToPath(new URL('./public/tan-mod-logo.png', import.meta.url));
const loopbackHosts = new Set(['127.0.0.1', '::1', 'localhost']);
const sessions = new Map();
const oauthStates = new Map();
const sessionCookie = 'tan_dashboard_session';
const sessionLifetimeMs = 8 * 60 * 60 * 1000;
const membershipCacheMs = 60 * 1000;

function readCookies(request) {
  return Object.fromEntries((request.headers.cookie ?? '').split(';').map((part) => {
    const separator = part.indexOf('=');
    return separator < 0 ? ['', ''] : [part.slice(0, separator).trim(), decodeURIComponent(part.slice(separator + 1).trim())];
  }).filter(([key]) => key));
}

function setSessionCookie(response, value, maxAge = 8 * 60 * 60) {
  response.setHeader('set-cookie', `${sessionCookie}=${encodeURIComponent(value)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`);
}

function setStateCookie(response, value, maxAge = 600) {
  response.setHeader('set-cookie', `tan_dashboard_oauth_state=${encodeURIComponent(value)}; Path=/auth/callback; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`);
}

function redirect(response, location) {
  response.writeHead(302, { location, 'cache-control': 'no-store' });
  response.end();
}

async function discordRequest(path, accessToken) {
  const response = await fetch(`https://discord.com/api/v10${path}`, { headers: { authorization: `Bearer ${accessToken}` } });
  if (!response.ok) throw new Error(`Discord API returned HTTP ${response.status}`);
  return response.json();
}

async function hasStaffRole(accessToken, guildId, roleId) {
  const member = await discordRequest(`/users/@me/guilds/${guildId}/member`, accessToken);
  return Array.isArray(member.roles) && member.roles.includes(roleId);
}

async function getStaffSession(request, guildId, roleId) {
  const id = readCookies(request)[sessionCookie];
  const session = id && sessions.get(id);
  if (!session || session.expiresAt <= Date.now()) {
    if (id) sessions.delete(id);
    return null;
  }
  if (Date.now() - session.roleCheckedAt > membershipCacheMs) {
    try {
      if (!await hasStaffRole(session.accessToken, guildId, roleId)) {
        sessions.delete(id);
        return null;
      }
      session.roleCheckedAt = Date.now();
    } catch {
      return null;
    }
  }
  return session;
}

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
  const oauthClientId = process.env.DASHBOARD_DISCORD_CLIENT_ID || process.env.CLIENT_ID || '';
  const oauthClientSecret = process.env.DASHBOARD_DISCORD_CLIENT_SECRET || '';
  const redirectUri = process.env.DASHBOARD_REDIRECT_URI || 'https://dashboard.tanstaff.xyz/auth/callback';
  const staffGuildId = process.env.DASHBOARD_STAFF_GUILD_ID || '884251376157339718';
  const staffRoleId = process.env.DASHBOARD_STAFF_ROLE_ID || '884251376207679538';
  const discordLoginEnabled = Boolean(oauthClientId && oauthClientSecret);
  if (!loopbackHosts.has(host) && !discordLoginEnabled && token.length < 32) {
    console.error('Dashboard is disabled: set DASHBOARD_TOKEN to at least 32 characters before exposing it on a public host.');
    return null;
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('DASHBOARD_PORT must be between 1 and 65535.');

  const server = createServer(async (request, response) => {
    const pathname = new URL(request.url ?? '/', `http://${host}`).pathname;
    if (pathname === '/auth/login') {
      if (!discordLoginEnabled) return redirect(response, '/?auth=not-configured');
      const state = randomBytes(32).toString('base64url');
      oauthStates.set(state, Date.now() + 10 * 60 * 1000);
      setStateCookie(response, state);
      const authorize = new URL('https://discord.com/oauth2/authorize');
      authorize.search = new URLSearchParams({ client_id: oauthClientId, redirect_uri: redirectUri, response_type: 'code', scope: 'identify guilds.members.read', state }).toString();
      return redirect(response, authorize.toString());
    }

    if (pathname === '/auth/callback') {
      const url = new URL(request.url ?? '/', `http://${host}`);
      const state = url.searchParams.get('state');
      const stateExpiresAt = state && oauthStates.get(state);
      const cookieState = readCookies(request).tan_dashboard_oauth_state;
      setStateCookie(response, '', 0);
      if (!discordLoginEnabled || !stateExpiresAt || stateExpiresAt < Date.now() || state !== cookieState || !url.searchParams.get('code')) {
        if (state) oauthStates.delete(state);
        return redirect(response, '/?auth=failed');
      }
      oauthStates.delete(state);
      try {
        const tokenResponse = await fetch('https://discord.com/api/v10/oauth2/token', {
          method: 'POST',
          headers: { 'content-type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ client_id: oauthClientId, client_secret: oauthClientSecret, grant_type: 'authorization_code', code: url.searchParams.get('code'), redirect_uri: redirectUri }),
        });
        if (!tokenResponse.ok) throw new Error('Discord token exchange failed');
        const oauthToken = await tokenResponse.json();
        const user = await discordRequest('/users/@me', oauthToken.access_token);
        if (!await hasStaffRole(oauthToken.access_token, staffGuildId, staffRoleId)) return redirect(response, '/?auth=not-staff');
        const id = randomBytes(32).toString('base64url');
        sessions.set(id, { user: { id: user.id, username: user.global_name || user.username, avatar: user.avatar }, accessToken: oauthToken.access_token, roleCheckedAt: Date.now(), expiresAt: Date.now() + sessionLifetimeMs });
        setSessionCookie(response, id);
        return redirect(response, '/');
      } catch (error) {
        console.error('Discord dashboard sign-in failed:', error.message);
        return redirect(response, '/?auth=failed');
      }
    }

    if (pathname === '/auth/logout') {
      const id = readCookies(request)[sessionCookie];
      if (id) sessions.delete(id);
      setSessionCookie(response, '', 0);
      return redirect(response, '/');
    }

    if (pathname === '/api/auth') {
      const session = discordLoginEnabled ? await getStaffSession(request, staffGuildId, staffRoleId) : null;
      return sendJson(response, 200, { enabled: discordLoginEnabled, signedIn: Boolean(session), user: session?.user ?? null });
    }

    if (pathname === '/api/status') {
      if (discordLoginEnabled) {
        const session = await getStaffSession(request, staffGuildId, staffRoleId);
        if (!session) return sendJson(response, 401, { error: 'Sign in with a Discord account that has the required staff role.' });
      } else if (!isAuthorized(request, token)) return sendJson(response, 401, { error: 'Unauthorized' });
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

    if (pathname === '/tan-mod-logo.png') {
      response.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'public, max-age=86400', 'x-content-type-options': 'nosniff' });
      return response.end(await readFile(logoPath));
    }
    if (pathname !== '/' && pathname !== '/index.html') {
      response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
      return response.end('Not found');
    }
    if (pathname === '/' && request.method === 'GET') {
      const page = await readFile(pagePath, 'utf8');
      const authUi = discordLoginEnabled
        ? '<a id="login" href="/auth/login">Sign in with Discord</a><a id="logout" href="/auth/logout" hidden>Sign out</a>'
        : '<span class="subtle">Discord staff sign-in is not configured yet.</span>';
      const pageWithAuth = page.replace(/<div class="auth-controls">[\s\S]*?<\/div>/, `<div class="auth-controls">${authUi}<input id="token" type="password" autocomplete="off" placeholder="Dashboard token (if configured)" aria-label="Dashboard token" ${discordLoginEnabled ? 'hidden' : ''}><button id="refresh" type="button">Refresh</button></div>`);
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
      return response.end(pageWithAuth);
    }
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
    response.end(await readFile(pagePath));
  });

  server.listen(port, host, () => console.log(`Dashboard listening at http://${host}:${port}`));
  server.on('error', (error) => console.error('Dashboard server failed:', error));
  return server;
}

