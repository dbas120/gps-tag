/** Unambiguous alphabet (no 0/O, 1/I/L) for join codes read aloud in a park. */
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

export function makeJoinCode(random: () => number = Math.random, length = 6): string {
  let s = '';
  for (let i = 0; i < length; i++) s += ALPHABET[Math.floor(random() * ALPHABET.length)];
  return s;
}

export function normalizeJoinCode(input: string): string {
  return input
    .toUpperCase()
    .split('')
    .filter((c) => ALPHABET.includes(c))
    .join('');
}

export const INVITE_SCHEME = 'gpstag';
export const INVITE_WEB_HOST = 'gpstag.app';

/** Payload encoded in invite links and QR codes. */
export interface InvitePayload {
  code: string;
  gameId?: string;
  offline?: boolean;
}

export function inviteUrl(p: InvitePayload): string {
  const parts = [`code=${p.code}`];
  if (p.gameId) parts.push(`g=${encodeURIComponent(p.gameId)}`);
  if (p.offline) parts.push('o=1');
  return `${INVITE_SCHEME}://join?${parts.join('&')}`;
}

function parseQuery(q: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const pair of q.split('&')) {
    const [k, v = ''] = pair.split('=');
    if (!k) continue;
    try {
      out[decodeURIComponent(k)] = decodeURIComponent(v.replace(/\+/g, ' '));
    } catch {
      /* ignore malformed pair */
    }
  }
  return out;
}

export function parseInvite(text: string): InvitePayload | null {
  const t = text.trim();
  const m = t.match(/^(?:gpstag:\/\/(?:\/)?join|https:\/\/gpstag\.app\/join)\?(.*)$/i);
  if (m) {
    const q = parseQuery(m[1]);
    const code = normalizeJoinCode(q.code ?? '');
    if (code.length !== 6) return null;
    return { code, gameId: q.g || undefined, offline: q.o === '1' };
  }
  const code = normalizeJoinCode(t);
  return code.length === 6 ? { code } : null;
}
