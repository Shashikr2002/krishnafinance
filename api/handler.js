// Vercel Function: every /api/* request is rewritten here (see vercel.json).
import { handle } from '../server/api.js';

let waitUntil;
try {
  ({ waitUntil } = await import('@vercel/functions')); // keeps Sheet/WhatsApp sync running after the reply
} catch {
  waitUntil = undefined;
}

async function run(request) {
  const url = new URL(request.url);
  const sub = url.searchParams.get('__p');
  if (sub !== null) {
    url.pathname = `/api/${sub}`;
    url.searchParams.delete('__p');
    const method = request.method;
    const body = method === 'GET' || method === 'HEAD' ? undefined : await request.arrayBuffer();
    request = new Request(url, { method, headers: request.headers, body });
  }
  return handle(request, process.env, undefined, waitUntil ? { waitUntil } : {});
}

export const GET = run;
export const POST = run;
export const PUT = run;
export const PATCH = run;
export const DELETE = run;
