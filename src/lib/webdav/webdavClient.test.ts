import { beforeEach, describe, expect, it, vi } from 'vitest';
import { cloudFetch } from '@/lib/sync/cloudHttp';
import { WebDAVClient } from './webdavClient';
import { detectAppRuntime } from '@/lib/app/runtime';

vi.mock('@/lib/sync/cloudHttp', () => ({ cloudFetch: vi.fn() }));
vi.mock('@/lib/app/runtime', () => ({ detectAppRuntime: vi.fn() }));

const fetch = vi.mocked(cloudFetch);
const key = 'brew-guide-data.json';
const client = () =>
  new WebDAVClient({
    url: 'https://dav.example.com',
    username: 'user',
    password: 'password',
    remotePath: 'brew',
  });

function respond(status: number, headers?: HeadersInit, body?: string) {
  fetch.mockResolvedValueOnce(new Response(body ?? null, { status, headers }));
}

describe('WebDAV sync transport', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(detectAppRuntime).mockReturnValue({
      runtime: 'web',
      capacitorPlatform: null,
    });
  });

  it('does not mistake note text for a WebDAV error response', async () => {
    const content = JSON.stringify({
      data: { note: '<d:error> ObjectNotFound does not exist' },
    });
    respond(200, {}, content);
    expect(await client().readSyncFile(key)).toBe(content);
  });

  it.each(['web', 'tauri', 'capacitor'] as const)(
    'prevents cached reads without adding browser preflight headers (%s)',
    async runtime => {
      vi.mocked(detectAppRuntime).mockReturnValue({
        runtime,
        capacitorPlatform: runtime === 'capacitor' ? 'android' : null,
      });
      respond(200, { ETag: '"v1"' }, '{}');
      await client().readSyncFile(key);
      const request = fetch.mock.calls[0][1];
      const headers = new Headers(request?.headers);
      expect(headers.get('Cache-Control')).toBe(
        runtime === 'web' ? null : 'no-cache'
      );
      expect(headers.has('Authorization')).toBe(true);
      expect(request?.cache).toBe('no-store');
    }
  );

  it('still rejects an XML error returned with a successful HTTP status', async () => {
    respond(
      200,
      { ETag: '"v1"' },
      ' <d:error xmlns:d="DAV:">ObjectNotFound</d:error>'
    );
    await expect(client().readSyncFile(key)).rejects.toThrow(
      'WebDAV 返回错误响应'
    );
  });

  it('copies a backup on the server without transferring its contents', async () => {
    respond(207, {}, '<d:multistatus xmlns:d="DAV:"/>');
    respond(201);
    expect(await client().copyFile(key, 'backups/backup.json')).toBe(true);
    expect(fetch.mock.calls.map(([, init]) => init?.method)).toEqual([
      'PROPFIND',
      'COPY',
    ]);
    const request = fetch.mock.calls[1][1];
    expect(new Headers(request?.headers).get('Destination')).toBe(
      'https://dav.example.com/brew/backups/backup.json'
    );
    expect(request?.body).toBeUndefined();
  });

  it('creates missing remotePath during testConnection and cleans up the probe file', async () => {
    const objectNotFound =
      '<d:error xmlns:d="DAV:"><s:exception>ObjectNotFound</s:exception><s:message>The resource of this location does not exist</s:message></d:error>';
    let uploadedBody = '';

    fetch
      .mockResolvedValueOnce(new Response(objectNotFound, { status: 404 }))
      .mockResolvedValueOnce(new Response(objectNotFound, { status: 404 }))
      .mockResolvedValueOnce(new Response(null, { status: 201 }))
      .mockImplementationOnce(async (_url, init) => {
        uploadedBody = String(init?.body ?? '');
        return new Response(null, { status: 201 });
      })
      .mockImplementationOnce(async () => new Response(uploadedBody, { status: 200 }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));

    expect(await client().testConnection()).toBe(true);
    expect(fetch.mock.calls.map(([url, init]) => [init?.method, url])).toEqual([
      ['PUT', expect.stringMatching(/^https:\/\/dav\.example\.com\/brew\/\.brew-guide-connection-test-.*\.json$/)],
      ['PROPFIND', 'https://dav.example.com/brew'],
      ['MKCOL', 'https://dav.example.com/brew'],
      ['PUT', expect.stringMatching(/^https:\/\/dav\.example\.com\/brew\/\.brew-guide-connection-test-.*\.json$/)],
      ['GET', expect.stringMatching(/^https:\/\/dav\.example\.com\/brew\/\.brew-guide-connection-test-.*\.json$/)],
      ['DELETE', expect.stringMatching(/^https:\/\/dav\.example\.com\/brew\/\.brew-guide-connection-test-.*\.json$/)],
    ]);
  });
});
