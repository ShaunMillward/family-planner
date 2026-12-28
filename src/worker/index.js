// The front door. Every request comes here first: the planner needs a sign-in, calendar links need their secret address,
// and anything else is an ordinary file.
import { isPrivate, isSetUp, whoIs } from './lock.js';
import { planner } from './planner.js';
import { calendar } from './calendar.js';

const headers = {
  'Content-Security-Policy':
    "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'Strict-Transport-Security': 'max-age=31536000',
  'X-Content-Type-Options': 'nosniff',
  'X-Robots-Tag': 'noindex, nofollow',
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
};

// Everything under /planner needs a sign-in. The calendar links don't, because calendar apps can't sign in:
// their long secret address is the key instead.
// `keys` is only passed by the tests; the live site fetches Cloudflare's own.
export async function handle(request, env, keys) {
  const url = new URL(request.url);
  // Always encrypted: calendar links carry a secret in their address.
  if (url.protocol === 'http:' && !['localhost', '127.0.0.1'].includes(url.hostname)) {
    url.protocol = 'https:';
    return Response.redirect(url.href, 301);
  }
  if (url.pathname === '/') return new Response(null, { status: 302, headers: { ...headers, Location: '/planner' } });
  const secret = isPrivate(url.pathname);
  const email = secret ? await whoIs(request, env, keys) : null;
  let response;
  if (secret && !email) {
    const page = await env.ASSETS.fetch(new Request(new URL(isSetUp(env) ? '/locked' : '/setup', url)));
    response = new Response(page.body, { status: 403, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
  } else {
    const found =
      (secret ? await planner(request, env, email) : await calendar(request, env)) || (await env.ASSETS.fetch(request));
    response = new Response(found.body, found);
  }
  for (const [name, value] of Object.entries(headers)) response.headers.set(name, value);
  if (secret) response.headers.set('Cache-Control', 'private, no-store');
  return response;
}

export default { fetch: (request, env) => handle(request, env) };
