// Who gets into the planner. If one of these fails, don't put it live.
import test from 'node:test';
import assert from 'node:assert/strict';
import { SignJWT, generateKeyPair } from 'jose';
import { whoIs, isPrivate, isSetUp } from '../src/worker/lock.js';
import { handle } from '../src/worker/index.js';

const env = { ACCESS_TEAM_DOMAIN: 'team.cloudflareaccess.com', ACCESS_AUD: 'our-site' };
const { publicKey, privateKey } = await generateKeyPair('RS256');
const other = await generateKeyPair('RS256');

const token = ({ aud = 'our-site', iss = 'https://team.cloudflareaccess.com', exp = '1h', key = privateKey } = {}) =>
  new SignJWT({ email: 'someone@example.com' })
    .setProtectedHeader({ alg: 'RS256' })
    .setAudience(aud)
    .setIssuer(iss)
    .setExpirationTime(exp)
    .sign(key);
const ask = (jwt, e = env) =>
  whoIs(new Request('https://x/planner', { headers: jwt ? { 'Cf-Access-Jwt-Assertion': jwt } : {} }), e, publicKey);

test('planner paths are private, however they are spelt', () => {
  for (const p of [
    '/planner',
    '/planner/',
    '/planner.html',
    '/PLANNER',
    '/%70lanner',
    '/%2570lanner',
    '//planner',
    '/x%2Fplanner',
    '/planner/plan.js',
    '/planner/api/planner',
    '/planner/api/planner/backups',
    '/%E0%A4%A',
  ])
    assert.equal(isPrivate(p), true, p);
  for (const p of ['/', '/styles/week.css', '/locked', '/calendar/abc.ics', '/404'])
    assert.equal(isPrivate(p), false, p);
});
test('a valid sign-in opens the door', async () => assert.equal(await ask(await token()), 'someone@example.com'));
test('no sign-in, no entry', async () => assert.equal(await ask(), null));
test('stays locked until Access is set up', async () => {
  assert.equal(await ask(await token(), { ACCESS_TEAM_DOMAIN: '', ACCESS_AUD: '' }), null);
});
test('wrong site, wrong team, expired or forged: no entry', async () => {
  assert.equal(await ask(await token({ aud: 'another-site' })), null);
  assert.equal(await ask(await token({ iss: 'https://evil.cloudflareaccess.com' })), null);
  assert.equal(await ask(await token({ exp: Math.floor(Date.now() / 1000) - 60 })), null);
  assert.equal(await ask(await token({ key: other.privateKey })), null);
});
test('a pasted https:// in the team domain is forgiven', async () => {
  assert.equal(
    await ask(await token(), { ...env, ACCESS_TEAM_DOMAIN: ' https://Team.cloudflareaccess.com/ ' }),
    'someone@example.com',
  );
  assert.equal(isSetUp({}), false);
  assert.equal(isSetUp({ ACCESS_TEAM_DOMAIN: 'https://', ACCESS_AUD: 'x' }), false);
  assert.equal(isSetUp(env), true);
});
test('strangers see the right page, and never the planner', async () => {
  const site = { ASSETS: { fetch: async (r) => new Response(new URL(r.url).pathname) } };
  const visit = async (path, e, jwt) => {
    const r = await handle(
      new Request(`https://x${path}`, { headers: jwt ? { 'Cf-Access-Jwt-Assertion': jwt } : {} }),
      { ...site, ...e },
      publicKey,
    );
    return [r.status, await r.text()];
  };
  assert.deepEqual(await visit('/planner', {}), [403, '/setup']);
  assert.deepEqual(await visit('/planner', env), [403, '/locked']);
  assert.deepEqual(await visit('/planner/api/planner', env), [403, '/locked']);
  assert.deepEqual(await visit('/planner', env, await token()), [200, '/planner']);
  const home = await handle(new Request('https://x/'), { ...site, ...env });
  assert.deepEqual([home.status, home.headers.get('Location')], [302, '/planner']);
  const plain = await handle(new Request('http://x/planner'), { ...site, ...env });
  assert.deepEqual([plain.status, plain.headers.get('Location')], [301, 'https://x/planner']);
});
