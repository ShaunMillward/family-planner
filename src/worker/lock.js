import { createRemoteJWKSet, jwtVerify } from 'jose';

/** Decode a path fully, so encoded spellings of /planner can't slip past. */
export function isPrivate(pathname) {
  let path = pathname;
  for (let i = 0; i < 5; i++) {
    let next;
    try {
      next = decodeURIComponent(path);
    } catch {
      return true;
    } // malformed: treat as private
    if (next === path) return /(^|[\\/])planner/i.test(path);
    path = next;
  }
  return true; // still encoded after five goes: not a real visitor
}

/** The two settings from Cloudflare Access, forgiving a pasted https:// or stray spaces. */
const settings = (env) => [
  (env.ACCESS_TEAM_DOMAIN ?? '')
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/\/+$/, '')
    .toLowerCase(),
  (env.ACCESS_AUD ?? '').trim(),
];
/** Until both are filled in, nobody gets in. */
export const isSetUp = (env) => settings(env).every(Boolean);

const keySets = new Map();
// The keys for your own Cloudflare Access team, fetched the first time they're needed.
function keysFor(team) {
  if (!keySets.has(team)) keySets.set(team, createRemoteJWKSet(new URL(`https://${team}/cdn-cgi/access/certs`)));
  return keySets.get(team);
}

/** The email address of whoever is signed in through Cloudflare Access for this site, or null. */
export async function whoIs(request, env, keys) {
  const [team, audience] = settings(env);
  const token = request.headers.get('Cf-Access-Jwt-Assertion');
  if (!team || !audience || !token) return null;
  try {
    const { payload } = await jwtVerify(token, keys ?? keysFor(team), {
      issuer: `https://${team}`,
      audience,
      algorithms: ['RS256'],
      requiredClaims: ['exp'],
    });
    return typeof payload.email === 'string' && payload.email ? payload.email.toLowerCase() : null;
  } catch {
    return null;
  }
}
