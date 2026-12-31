import test from 'node:test';
import assert from 'node:assert/strict';
import { authorizeHttpRequest, createHttpSecurityConfig } from './httpSecurity';

test('local defaults reject DNS rebinding and cross-origin requests', () => {
  const c = createHttpSecurityConfig({}, 3000);
  assert.equal(c.host, '127.0.0.1');
  assert.equal(authorizeHttpRequest(c, { host: 'localhost:3000' }), 200);
  assert.equal(authorizeHttpRequest(c, { host: 'evil.example' }), 403);
  assert.equal(authorizeHttpRequest(c, { host: 'localhost:3000', origin: 'https://evil.example' }), 403);
  assert.equal(authorizeHttpRequest(c, { host: 'localhost:3000', fetchSite: 'cross-site' }), 403);
  assert.equal(authorizeHttpRequest(c, { host: 'localhost:3000', origin: 'null' }), 403);
});

test('remote binding fails closed without strong credentials and production mode', () => {
  assert.throws(() => createHttpSecurityConfig({ SHADOW_BIND_HOST: '0.0.0.0' }, 3000));
  assert.throws(() => createHttpSecurityConfig({
    SHADOW_BIND_HOST: '0.0.0.0', SHADOW_ACCESS_TOKEN: 'a'.repeat(32),
    SHADOW_ALLOWED_ORIGINS: 'https://shadow.example'
  }, 3000));
});

test('protected deployment supports browser Basic and API Bearer authentication', () => {
  const token = 'a'.repeat(32);
  const c = createHttpSecurityConfig({
    NODE_ENV: 'production', SHADOW_BIND_HOST: '0.0.0.0',
    SHADOW_ACCESS_TOKEN: token, SHADOW_ALLOWED_ORIGINS: 'https://shadow.example'
  }, 3000);
  const headers = { host: 'shadow.example', origin: 'https://shadow.example' };
  assert.equal(authorizeHttpRequest(c, headers), 401);
  assert.equal(authorizeHttpRequest(c, { ...headers, authorization: 'Bearer invalid' }), 401);
  assert.equal(authorizeHttpRequest(c, { ...headers, authorization: 'Bearer ' + token }), 200);
  assert.equal(authorizeHttpRequest(c, { ...headers, authorization: 'Basic ' + Buffer.from('shadow:' + token).toString('base64') }), 200);
});
