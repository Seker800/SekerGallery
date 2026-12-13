import { open } from 'node:fs/promises';
import { Readable } from 'node:stream';

export async function captureMediaResponse(
  request: Request,
  source: { filename: string; mimeType: string },
) {
  if (request.method !== 'GET' && request.method !== 'HEAD')
    return new Response(null, { status: 405 });
  const file = await open(source.filename, 'r').catch(() => null);
  if (!file) return new Response(null, { status: 404 });
  let streaming = false;
  try {
    const { size } = await file.stat();
    const headers = new Headers({
      'accept-ranges': 'bytes',
      'cache-control': 'no-store',
      'content-type': source.mimeType,
      'x-content-type-options': 'nosniff',
    });
    const range = request.headers.get('range');
    let start = 0;
    let end = size - 1;
    if (range) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(range);
      if (!match || (!match[1] && !match[2]))
        return new Response(null, { status: 416, headers: { 'content-range': `bytes */${size}` } });
      if (match[1]) {
        start = Number(match[1]);
        if (match[2]) end = Math.min(end, Number(match[2]));
      } else {
        start = Math.max(0, size - Number(match[2]));
      }
      if (!Number.isSafeInteger(start) || start > end)
        return new Response(null, { status: 416, headers: { 'content-range': `bytes */${size}` } });
      headers.set('content-range', `bytes ${start}-${end}/${size}`);
    }
    headers.set('content-length', String(end - start + 1));
    const status = range ? 206 : 200;
    if (request.method === 'HEAD' || !size) return new Response(null, { status, headers });
    const stream = file.createReadStream({ start, end, signal: request.signal });
    streaming = true;
    return new Response(Readable.toWeb(stream) as ReadableStream<Uint8Array>, { status, headers });
  } finally {
    if (!streaming) await file.close();
  }
}
