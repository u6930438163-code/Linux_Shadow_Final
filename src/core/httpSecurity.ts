import { createHash, timingSafeEqual } from 'node:crypto';

export interface HttpSecurityConfig {
  host: string;
  allowedHosts: Set<string>;
  allowedOrigins: Set<string>;
  token?: string;
}

export function createHttpSecurityConfig(env: NodeJS.ProcessEnv, port: number): HttpSecurityConfig {
  const host = env.SHADOW_BIND_HOST?.trim() || '127.0.0.1';
  const loopback = ['127.0.0.1', '::1', 'localhost'].includes(host);
  const localHosts = ['localhost', '127.0.0.1', '[::1]'].flatMap(h => [h, `${h}:${port}`]);
  const allowedHosts = new Set(localHosts);
  const allowedOrigins = new Set(localHosts.map(h => `http://${h}`));
  const remoteOrigins = (env.SHADOW_ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
  for (const raw of remoteOrigins) {
    const url = new URL(raw);
    if (url.protocol !== 'https:' || url.origin !== raw || url.username || url.password) {
      throw new Error('SHADOW_ALLOWED_ORIGINS must contain exact HTTPS origins');
    }
    allowedHosts.add(url.host.toLowerCase());
    allowedOrigins.add(url.origin);
  }
  const token = env.SHADOW_ACCESS_TOKEN?.trim();
  if ((!loopback || remoteOrigins.length || token || env.NODE_ENV === 'production') && (!token || token.length < 24)) {
    throw new Error('Configure SHADOW_ACCESS_TOKEN (at least 24 characters) for protected/remote access');
  }
  if (!loopback && env.NODE_ENV !== 'production') {
    throw new Error('Non-loopback bind is allowed only in production behind HTTPS');
  }
  if (!loopback && !remoteOrigins.length) {
    throw new Error('Remote binding requires SHADOW_ALLOWED_ORIGINS');
  }
  return { host, allowedHosts, allowedOrigins, token };
}

function equalSecret(actual: string, expected: string): boolean {
  const digest = (s: string) => createHash('sha256').update(s).digest();
  return timingSafeEqual(digest(actual), digest(expected));
}

export function authorizeHttpRequest(config: HttpSecurityConfig, headers: {
  host?: string; origin?: string; authorization?: string; fetchSite?: string;
}): 200 | 401 | 403 {
  if (!headers.host || !config.allowedHosts.has(headers.host.toLowerCase())) return 403;
  if (headers.origin && !config.allowedOrigins.has(headers.origin)) return 403;
  if (headers.fetchSite === 'cross-site') return 403;
  if (!config.token) return 200;
  const auth = headers.authorization || '';
  if (auth.length > 4096) return 401;
  if (auth.startsWith('Bearer ') && equalSecret(auth.slice(7), config.token)) return 200;
  if (auth.startsWith('Basic ')) {
    const credentials = Buffer.from(auth.slice(6), 'base64').toString('utf8');
    if (equalSecret(credentials, `shadow:${config.token}`)) return 200;
  }
  return 401;
}
