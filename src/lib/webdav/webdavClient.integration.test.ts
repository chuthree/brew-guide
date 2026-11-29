import { createServer, type Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { WebDAVClient } from './webdavClient';

// Opt in with a disposable local SFTPGo portable instance; never use user storage.
const serverUrl = process.env.SFTPGO_TEST_URL;
describe.skipIf(!serverUrl)(
  'real SFTPGo through the browser proxy transport',
  () => {
    let proxy: Server;
    let proxyUrl: string;
    const root = `brew-guide-test-${crypto.randomUUID()}`;
    const authorization = `Basic ${btoa('brew-test:brew-test-only')}`;

    const client = () =>
      new WebDAVClient({
        url: serverUrl!,
        username: 'brew-test',
        password: 'brew-test-only',
        remotePath: root,
        proxyUrl,
      });

    beforeAll(async () => {
      if (new URL(serverUrl!).hostname !== '127.0.0.1') {
        throw new Error(
          'Integration tests only support disposable loopback servers'
        );
      }
      proxy = createServer(async (req, res) => {
        try {
          const url = new URL(req.url!, 'http://127.0.0.1').searchParams.get(
            'url'
          )!;
          if (
            url !== `${serverUrl}/${root}` &&
            !url.startsWith(`${serverUrl}/${root}/`)
          )
            throw new Error('Unexpected target');
          const chunks: Buffer[] = [];
          for await (const chunk of req) chunks.push(Buffer.from(chunk));
          const body = Buffer.concat(chunks);
          const headers = new Headers();
          for (const [key, value] of Object.entries(req.headers)) {
            if (
              value &&
              !['host', 'connection', 'content-length'].includes(key)
            ) {
              headers.set(key, Array.isArray(value) ? value.join(',') : value);
            }
          }
          const upstream = await fetch(url, {
            method: req.method,
            headers,
            body: body.length ? body : undefined,
          });
          const data = Buffer.from(await upstream.arrayBuffer());
          res.writeHead(upstream.status, Object.fromEntries(upstream.headers));
          res.end(data);
        } catch {
          res.writeHead(502).end();
        }
      });
      await new Promise<void>(resolve => proxy.listen(0, '127.0.0.1', resolve));
      const address = proxy.address();
      if (!address || typeof address === 'string')
        throw new Error('Missing proxy address');
      proxyUrl = `http://127.0.0.1:${address.port}/?url=`;
      expect(await client().uploadFile('seed.json', '{}')).toBe(true);
    });

    afterAll(async () => {
      try {
        if (proxyUrl) {
          const deleted = await fetch(`${serverUrl}/${root}`, {
            method: 'DELETE',
            headers: { Authorization: authorization },
          });
          expect(deleted.ok || deleted.status === 404).toBe(true);
        }
      } finally {
        if (proxy)
          await new Promise<void>((resolve, reject) =>
            proxy.close(error => (error ? reject(error) : resolve()))
          );
      }
    });

    it('updates the main file and restores the server-side copy through the proxy', async () => {
      const dav = client();
      const key = 'data.json';
      const backup = 'backups/backup.json';
      expect(await dav.uploadFile(key, '{"v":1}')).toBe(true);
      expect(await dav.copyFile(key, backup)).toBe(true);
      expect(await dav.uploadFile(key, '{"v":2}')).toBe(true);
      expect(await dav.readSyncFile(key)).toBe('{"v":2}');
      expect(await dav.readSyncFile(backup)).toBe('{"v":1}');
    });
  }
);
