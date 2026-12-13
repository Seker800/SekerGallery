import { createHash } from 'node:crypto';
import { createReadStream, openAsBlob } from 'node:fs';
import { LIBRARY_ROUTE, resolveObjectUploadUrl } from '@sekereagle/library-core';
import { readAuthenticatedIdentity, type AuthenticatedIdentity } from './authenticated-owner';

const uploadPath = `/api/${LIBRARY_ROUTE.TEMPORARY}/uploads`;
const uuid = /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i;
export interface UploadSession {
  id: string;
  partSize: number;
}
export interface CaptureUpload {
  originalName: string;
  mimeType: 'image/png' | 'video/mp4';
  session?: UploadSession;
  contentSha256?: string;
}
export type UploadResult = 'pending' | { assetId: string };
interface Part {
  partNumber: number;
  etag: string;
}
export interface CaptureCredentials {
  origin: string;
  cookie: string;
  identity: AuthenticatedIdentity;
}

export function sameAccount(left: AuthenticatedIdentity, right: AuthenticatedIdentity) {
  return left.ownerId === right.ownerId && left.deploymentId === right.deploymentId;
}

export function validSession(value: UploadSession) {
  return uuid.test(value.id) && Number.isSafeInteger(value.partSize) && value.partSize > 0;
}

function request(origin: string, cookie: string, path: string, body?: unknown) {
  return fetch(new URL(path, origin), {
    redirect: 'error',
    cache: 'no-store',
    signal: AbortSignal.timeout(body ? 660_000 : 20_000),
    headers: {
      cookie,
      origin,
      ...(body ? { 'content-type': 'application/json' } : {}),
    },
    ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}),
  });
}

export async function identifyCaptureAccount(origin: string, cookie: string) {
  const response = await request(origin, cookie, '/api/auth/me');
  return response.ok ? readAuthenticatedIdentity(await response.json()) : null;
}

async function read<T>(response: Response): Promise<T> {
  if (!response.ok) {
    const result: unknown = await response.json().catch(() => null);
    const message =
      result &&
      typeof result === 'object' &&
      'message' in result &&
      typeof result.message === 'string'
        ? result.message
        : `HTTP ${response.status}`;
    throw new Error(message);
  }
  return response.json() as Promise<T>;
}

export async function uploadCapture(
  filePath: string,
  item: CaptureUpload,
  credentials: CaptureCredentials,
  saveSession: (session?: UploadSession) => Promise<void>,
): Promise<UploadResult> {
  const { origin, cookie } = credentials;
  const api = (path: string, body?: unknown) => request(origin, cookie, uploadPath + path, body);
  const file = await openAsBlob(filePath);
  let session = item.session;
  if (session) {
    if (!validSession(session)) throw new Error('无效的截录屏上传记录。');
    const response = await api(`/${session.id}`);
    if (response.status === 404 || response.status === 410) {
      await saveSession();
      session = undefined;
    } else {
      const status = await read<{ status: string; lastError?: string; eagleAssetId?: string }>(
        response,
      );
      if (status.status === 'COMPLETED') {
        if (!status.eagleAssetId) throw new Error('上传完成，但缺少图库资源编号。');
        return { assetId: status.eagleAssetId };
      }
      if (['ASSEMBLED', 'FINALIZING'].includes(status.status)) return 'pending';
      if (status.status === 'FAILED') throw new Error(status.lastError || '服务端未能处理截录屏。');
      if (status.status === 'ABORTED') {
        await saveSession();
        session = undefined;
      }
    }
  }
  const resumed = !!session;
  if (!session) {
    let contentSha256 = item.contentSha256;
    if (!contentSha256) {
      const hash = createHash('sha256');
      for await (const chunk of createReadStream(filePath) as AsyncIterable<Buffer>)
        hash.update(chunk);
      contentSha256 = hash.digest('hex');
    }
    session = await read<UploadSession>(
      await api('', {
        originalName: item.originalName,
        mimeType: item.mimeType,
        size: file.size,
        contentSha256,
      }),
    );
    if (!validSession(session)) throw new Error('服务端返回了无效的上传会话。');
    await saveSession(session);
  }
  const base = `/${session.id}`;
  const count = Math.ceil(file.size / session.partSize);
  const previous = resumed
    ? await read<{ parts: Part[] }>(await api(`${base}/parts`))
    : { parts: [] };
  const parts = new Map(previous.parts.map((p) => [p.partNumber, p]));
  const partNumbers = Array.from({ length: count }, (_, index) => index + 1).filter(
    (part) => !parts.has(part),
  );
  if (partNumbers.length) {
    const signed = await read<{ parts: { partNumber: number; uploadUrl: string }[] }>(
      await api(`${base}/parts`, { partNumbers }),
    );
    const urls = new Map(signed.parts.map((part) => [part.partNumber, part.uploadUrl]));
    for (const partNumber of partNumbers) {
      const part = file.slice((partNumber - 1) * session.partSize, partNumber * session.partSize);
      const put = async (url: string | undefined) => {
        if (!url) throw new Error('服务端未返回分片上传地址。');
        return fetch(resolveObjectUploadUrl(url, origin), {
          method: 'PUT',
          body: part,
          redirect: 'error',
          signal: AbortSignal.timeout(660_000),
        });
      };
      let response = await put(urls.get(partNumber));
      if (response.status === 403) {
        await response.body?.cancel();
        const fresh = await read<{ uploadUrl: string }>(
          await api(`${base}/parts/${partNumber}`, {}),
        );
        response = await put(fresh.uploadUrl);
      }
      const etag = response.headers.get('etag');
      await response.body?.cancel();
      if (!response.ok || !etag) throw new Error(`上传分片失败（HTTP ${response.status}）。`);
      parts.set(partNumber, { partNumber, etag });
    }
  }
  const result = await read<{ assetId?: string }>(
    await api(`${base}/complete`, {
      parts: [...parts.values()].sort((a, b) => a.partNumber - b.partNumber),
    }),
  );
  return result.assetId ? { assetId: result.assetId } : 'pending';
}
