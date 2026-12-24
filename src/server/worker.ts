// Worker：静的アセットの配信と、合言葉ごとの部屋（Durable Object）への振り分け。
import { ROOM } from '../rules/params';
export { TavernRoom } from './room';

export interface Env {
  TAVERN_ROOM: DurableObjectNamespace;
  ASSETS: Fetcher;
}

export function normalizeCode(code: string): string {
  return code.toUpperCase().replace(/[^0-9A-Z]/g, '').slice(0, ROOM.codeLength);
}

export function isValidCode(code: string): boolean {
  return code.length === ROOM.codeLength && [...code].every((ch) => ROOM.codeChars.includes(ch));
}

function randomCode(): string {
  const buf = new Uint32Array(ROOM.codeLength);
  crypto.getRandomValues(buf);
  return [...buf].map((n) => ROOM.codeChars[n % ROOM.codeChars.length]).join('');
}

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8' } });

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const stubFor = (code: string) => env.TAVERN_ROOM.get(env.TAVERN_ROOM.idFromName(code));

    if (url.pathname === '/api/create' && request.method === 'POST') {
      // 使用中の合言葉に当たったら作り直す
      for (let i = 0; i < ROOM.createRetries; i++) {
        const code = randomCode();
        const res = await stubFor(code).fetch(`https://room/reserve?code=${code}`, { method: 'POST' });
        if (res.ok) return json({ code });
      }
      return json({ error: '空いている合言葉が見つかりませんでした。時間をおいて試してください。' }, 503);
    }

    if (url.pathname === '/api/room') {
      const code = normalizeCode(url.searchParams.get('code') ?? '');
      if (!isValidCode(code)) return json({ error: `合言葉は${ROOM.codeLength}文字です` }, 400);
      return stubFor(code).fetch(`https://room/status?code=${code}`);
    }

    if (url.pathname === '/ws') {
      if (request.headers.get('Upgrade') !== 'websocket') return new Response('websocket only', { status: 426 });
      const code = normalizeCode(url.searchParams.get('code') ?? '');
      if (!isValidCode(code)) return new Response('bad code', { status: 400 });
      return stubFor(code).fetch(new Request(`https://room/ws?code=${code}`, request));
    }

    return env.ASSETS.fetch(request);
  },
} satisfies ExportedHandler<Env>;
