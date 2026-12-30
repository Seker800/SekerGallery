import {
  LIBRARY_MODES,
  LIBRARY_ROUTE,
  libraryModeForRoute,
  type LibraryMode,
} from '@sekereagle/library-core';
import type { AuthenticatedIdentity } from './authenticated-owner';
import type { DesktopMediaIdentity } from '../shared/media-identity';
import { isLibraryReadPath, type LibraryReadResponse } from '../shared/library-read';

type Rendition = { kind: string; bytes: number; contentType: string };
type Projection = {
  mode: LibraryMode;
  sequence: number;
  renditions: Map<string, Rendition>;
  capture?: { mimeType: 'image/png' | 'video/mp4'; byteSize: number };
  mediaRevision?: number;
  pyramid?: { id: string; revision?: number };
};
type CachedFile = { logicalBytes: number; contentType: string };
const UUID_BODY = '[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}';
const UUID = new RegExp(`^${UUID_BODY}$`, 'iu');
const PYRAMID_READ = new RegExp(
  `^/api/(${Object.values(LIBRARY_ROUTE).join('|')})/assets/(${UUID_BODY})/pyramid$`,
  'i',
);
const record = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;

/** Transient evidence from real authenticated server reads, never renderer-provided DTOs.
 * Same freshness as the list, no per-file timer or persisted authorization lease. */
export class MediaSnapshotAuthorization {
  private generation = 0;
  private sequence = 0;
  private changes: { epoch: string; revisions: Map<LibraryMode, string> } | null = null;
  private readonly assets = new Map<string, Projection>();
  private readonly maxEntries: number;
  constructor(
    private readonly options: {
      fetch: (path: string, init: RequestInit) => Promise<Response>;
      authenticatedOwner: () => Promise<AuthenticatedIdentity | null>;
      maxEntries?: number;
    },
  ) {
    const budget = options.maxEntries ?? 12_000;
    if (!Number.isSafeInteger(budget) || budget < 1)
      throw new Error('Invalid media snapshot budget');
    this.maxEntries = budget;
  }

  reset(): void {
    this.invalidateProjections();
    this.changes = null;
  }

  /** Fence earlier reads before a page write. The revision baseline grants no access
   * and lets the next unchanged poll keep lists fetched after this invalidation. */
  invalidateProjections(): void {
    this.generation++;
    this.assets.clear();
  }

  invalidateAsset(assetId: string): void {
    // Fence all in-flight reads; otherwise an older list could re-grant the asset.
    this.generation++;
    for (const key of this.assets.keys()) if (key.endsWith(`\n${assetId}`)) this.assets.delete(key);
  }

  captureOriginal(identity: AuthenticatedIdentity, assetId: string) {
    return this.assets.get(this.key(identity, 'TEMPORARY', assetId))?.capture;
  }

  /** A projection for this exact asset exists but does not authorize the cached file:
   * the page already knows it was deleted, made private or changed. */
  denies(media: DesktopMediaIdentity, identity: AuthenticatedIdentity, file: CachedFile): boolean {
    const key = this.key(identity, media.libraryMode ?? 'MATERIAL', media.assetId);
    return this.assets.has(key) && !this.allows(media, identity, file);
  }

  allows(media: DesktopMediaIdentity, identity: AuthenticatedIdentity, file: CachedFile): boolean {
    const key = this.key(identity, media.libraryMode ?? 'MATERIAL', media.assetId);
    const projection = this.assets.get(key);
    if (media.kind === 'TILE') {
      if (
        !projection?.pyramid ||
        projection.pyramid.id !== media.pyramidId ||
        file.contentType !== 'image/webp' ||
        !(file.logicalBytes > 0)
      )
        return false;
      this.assets.delete(key);
      this.assets.set(key, projection);
      return true;
    }
    const rendition = projection?.renditions.get(media.renditionId);
    if (
      !rendition ||
      rendition.kind !== media.renditionKind ||
      rendition.bytes !== file.logicalBytes ||
      rendition.contentType !== file.contentType
    )
      return false;
    this.assets.delete(key);
    this.assets.set(key, projection!);
    return true;
  }

  async read(path: string, signal?: AbortSignal): Promise<LibraryReadResponse> {
    if (!isLibraryReadPath(path)) throw new Error('Unsupported library read');
    signal?.throwIfAborted();
    const generation = this.generation;
    const sequence = ++this.sequence;
    try {
      const identity = await this.options.authenticatedOwner();
      if (generation !== this.generation)
        throw new Error('Library snapshot changed during identity read');
      if (!identity) {
        this.reset();
        return { status: 401, body: '', contentType: 'application/json' };
      }
      const response = await this.options.fetch(path, {
        signal,
        credentials: 'include',
        redirect: 'error',
        headers: { accept: 'application/json', 'cache-control': 'no-store' },
      });
      const body = await response.text();
      signal?.throwIfAborted();
      if (generation !== this.generation) throw new Error('Library snapshot changed during read');
      const contentType = response.headers.get('content-type') ?? 'application/json';
      if (response.ok) {
        const value: unknown = JSON.parse(body);
        const pathname = path.split('?', 1)[0]!;
        if (pathname === '/api/library/changes') this.observeChanges(value);
        else if (PYRAMID_READ.test(pathname))
          this.observePyramid(pathname, value, identity, sequence);
        else this.observeAssets(path, value, identity, sequence);
      } else this.reset();
      return { status: response.status, body, contentType };
    } catch (error) {
      if (
        generation === this.generation &&
        (!signal?.aborted || path.startsWith('/api/library/changes'))
      )
        this.reset();
      throw error;
    }
  }

  private observeChanges(value: unknown): void {
    const body = record(value),
      scopes = record(body?.scopes);
    const revisions = new Map<LibraryMode, string>();
    if (typeof body?.epoch !== 'string') {
      this.reset();
      return;
    }
    for (const mode of LIBRARY_MODES) {
      const scope = record(scopes?.[mode]);
      if (!scope && (mode === 'WORKS' || mode === 'TEMPORARY')) continue;
      const values: string[] = [];
      for (const kind of ['ASSETS', 'LABELS', 'PEOPLE']) {
        if (typeof scope?.[kind] !== 'string') {
          this.reset();
          return;
        }
        values.push(scope[kind]);
      }
      revisions.set(mode, JSON.stringify(values));
    }
    const previous = this.changes;
    if (
      !previous ||
      previous.epoch !== body.epoch ||
      previous.revisions.size !== revisions.size ||
      [...previous.revisions.keys()].some((mode) => !revisions.has(mode))
    ) {
      this.invalidateProjections();
    } else {
      const changed = new Set(
        LIBRARY_MODES.filter((mode) => previous.revisions.get(mode) !== revisions.get(mode)),
      );
      if (changed.size) {
        // Fence older reads, but retain authenticated evidence for unchanged libraries.
        this.generation++;
        for (const [key, projection] of this.assets)
          if (changed.has(projection.mode) || !revisions.has(projection.mode))
            this.assets.delete(key);
      }
    }
    this.changes = { epoch: body.epoch, revisions };
  }

  private observePyramid(
    path: string,
    value: unknown,
    identity: AuthenticatedIdentity,
    sequence: number,
  ): void {
    const match = PYRAMID_READ.exec(path);
    if (!match) {
      this.reset();
      return;
    }
    const mode = libraryModeForRoute(match[1]!.toLowerCase())!;
    const assetId = match[2]!.toLowerCase();
    const body = record(value);
    const id = typeof body?.id === 'string' && UUID.test(body.id) ? body.id.toLowerCase() : null;
    const reportedRevision = body?.revision;
    if (
      !id ||
      (reportedRevision !== undefined &&
        (typeof reportedRevision !== 'number' ||
          !Number.isSafeInteger(reportedRevision) ||
          reportedRevision < 0))
    ) {
      this.reset();
      return;
    }
    const key = this.key(identity, mode, assetId);
    const previous = this.assets.get(key);
    if (previous && previous.sequence > sequence) return;
    const projection: Projection = previous ?? { mode, sequence, renditions: new Map() };
    projection.sequence = sequence;
    const revision =
      typeof reportedRevision === 'number' ? reportedRevision : previous?.mediaRevision;
    projection.pyramid = revision === undefined ? { id } : { id, revision };
    this.assets.delete(key);
    this.assets.set(key, projection);
    while (this.assets.size > this.maxEntries) this.assets.delete(this.assets.keys().next().value!);
  }

  private observeAssets(
    path: string,
    value: unknown,
    identity: AuthenticatedIdentity,
    sequence: number,
  ): void {
    const mode = libraryModeForRoute(path.split('/')[2]?.toLowerCase() ?? '');
    if (!mode) return;
    const body = record(value);
    if (!body) {
      this.reset();
      return;
    }
    const items: unknown[] = Array.isArray(body.items) ? body.items : [body];
    const covers: unknown[] = Array.isArray(body.photoStacks)
      ? body.photoStacks.map((stack) => record(stack)?.cover)
      : [];
    for (const value of [...items, ...covers]) {
      const asset = record(value);
      if (typeof asset?.id !== 'string' || !UUID.test(asset.id)) continue;
      const assetId = asset.id.toLowerCase();
      const key = this.key(identity, mode, assetId);
      const previous = this.assets.get(key);
      if ((previous?.sequence ?? 0) > sequence) continue;
      const renditions = new Map<string, Rendition>();
      const renditionRows = Array.isArray(asset.renditions) ? asset.renditions : null;
      const mediaRevision = Number.isSafeInteger(asset.mediaRevision)
        ? (asset.mediaRevision as number)
        : undefined;
      const eligible =
        asset.isPrivate === false &&
        asset.deletedAt === null &&
        asset.libraryMode === mode &&
        mediaRevision !== undefined &&
        renditionRows !== null;
      if (eligible && renditionRows) {
        for (const value of renditionRows) {
          const r = record(value);
          if (
            typeof r?.id === 'string' &&
            UUID.test(r.id) &&
            ['THUMBNAIL', 'PREVIEW', 'POSTER'].includes(String(r.kind)) &&
            r.revision === asset.mediaRevision &&
            r.mimeType === 'image/webp' &&
            Number.isSafeInteger(r.byteSize) &&
            Number(r.byteSize) > 0
          )
            renditions.set(r.id, {
              kind: String(r.kind),
              bytes: Number(r.byteSize),
              contentType: 'image/webp',
            });
        }
      }
      const previousPyramid = previous?.pyramid;
      const expectedRevision = previousPyramid?.revision ?? previous?.mediaRevision;
      const pyramid =
        eligible && previousPyramid && expectedRevision === mediaRevision
          ? previousPyramid
          : undefined;
      this.assets.delete(key);
      this.assets.set(key, {
        mode,
        sequence,
        renditions,
        ...(eligible &&
        mode === 'TEMPORARY' &&
        mediaRevision === 1 &&
        (asset.mimeType === 'image/png' || asset.mimeType === 'video/mp4') &&
        typeof asset.byteSize === 'number' &&
        Number.isSafeInteger(asset.byteSize) &&
        asset.byteSize > 0
          ? { capture: { mimeType: asset.mimeType, byteSize: asset.byteSize } }
          : {}),
        ...(mediaRevision !== undefined ? { mediaRevision } : {}),
        ...(pyramid ? { pyramid } : {}),
      });
      while (this.assets.size > this.maxEntries)
        this.assets.delete(this.assets.keys().next().value!);
    }
  }
  private key(identity: AuthenticatedIdentity, mode: string, assetId: string): string {
    return `${identity.deploymentId}\n${identity.ownerId}\n${mode}\n${assetId}`;
  }
}
