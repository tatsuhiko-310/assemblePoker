// Worker：静的アセット配信とルーム振り分け（§12-1）
import { BALANCE } from '../rules/constants';
export { MatchRoom } from './room';

export interface Env {
  MATCH_ROOM: DurableObjectNamespace;
  ASSETS: Fetcher;
}

export function normalizeCode(code: string): string {
  return code.toUpperCase().replace(/[^0-9A-Z]/g, '').slice(0, BALANCE.room.codeLength);
}

export function isValidCode(code: string): boolean {
  return code.length === BALANCE.room.codeLength && [...code].every((ch) => BALANCE.room.codeChars.includes(ch));
}

function randomCode(): string {
  const chars = BALANCE.room.codeChars;
  const buf = new Uint32Array(BALANCE.room.codeLength);
  crypto.getRandomValues(buf);
  return [...buf].map((n) => chars[n % chars.length]).join('');
}

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8' } });

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === '/api/create' && request.method === 'POST') {
      const body = (await request.json().catch(() => ({}))) as { handCount?: number };
      // 衝突処理：稼働中の試合があるコードは避けて再生成（最大10回）（§12-4）
      for (let i = 0; i < BALANCE.room.createRetries; i++) {
        const code = randomCode();
        const stub = env.MATCH_ROOM.get(env.MATCH_ROOM.idFromName(code));
        const res = await stub.fetch(`https://room/reserve?code=${code}&hands=${body.handCount ?? ''}`, { method: 'POST' });
        if (res.ok) return json({ code });
      }
      return json({ error: '空いている合い言葉が見つかりませんでした。時間をおいて再度お試しください。' }, 503);
    }

    if (url.pathname === '/api/room') {
      const code = normalizeCode(url.searchParams.get('code') ?? '');
      if (!isValidCode(code)) return json({ error: '合い言葉は4文字です' }, 400);
      const stub = env.MATCH_ROOM.get(env.MATCH_ROOM.idFromName(code));
      return stub.fetch(`https://room/status?code=${code}`);
    }

    if (url.pathname === '/ws') {
      if (request.headers.get('Upgrade') !== 'websocket') return new Response('websocket only', { status: 426 });
      const code = normalizeCode(url.searchParams.get('code') ?? '');
      if (!isValidCode(code)) return new Response('bad code', { status: 400 });
      const stub = env.MATCH_ROOM.get(env.MATCH_ROOM.idFromName(code));
      return stub.fetch(new Request(`https://room/ws?code=${code}`, request));
    }

    return env.ASSETS.fetch(request);
  },
} satisfies ExportedHandler<Env>;
