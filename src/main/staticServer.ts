// In the packaged app the renderer is served from http://127.0.0.1 instead of
// file:// so it has a real web origin (YouTube embeds refuse file:// origins).

import http from 'http';
import fs from 'fs';
import path from 'path';

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.ico': 'image/x-icon',
};

export function startRendererServer(rendererDir: string, port: number): Promise<string> {
  const root = path.normalize(rendererDir);
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      try {
        const reqPath = decodeURIComponent((req.url || '/').split('?')[0]);
        const rel = reqPath === '/' ? 'hub.html' : reqPath.replace(/^\/+/, '');
        const filePath = path.normalize(path.join(root, rel));
        if (!filePath.startsWith(root)) {
          res.writeHead(403);
          return res.end();
        }
        const data = fs.readFileSync(filePath);
        res.writeHead(200, {
          'Content-Type': MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream',
          'Cache-Control': 'no-cache',
        });
        res.end(data);
      } catch {
        res.writeHead(404);
        res.end('Not found');
      }
    });
    const url = `http://localhost:${port}`;
    server.on('error', () => resolve(url));
    server.listen(port, '127.0.0.1', () => resolve(url));
  });
}
