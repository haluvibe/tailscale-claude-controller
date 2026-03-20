import { createServer } from 'http';
import { createServer as createHttpsServer } from 'https';
import fs from 'fs';
import path from 'path';
import next from 'next';
import crypto from 'crypto';
import { initWebSocket, getToken } from './src/lib/wsServer';

const dev = process.env.NODE_ENV !== 'production';
const port = parseInt(process.env.PORT || '3000');
const httpsPort = parseInt(process.env.HTTPS_PORT || '3443');

// Generate auth token if not set
if (!process.env.AUTH_TOKEN) {
  process.env.AUTH_TOKEN = crypto.randomBytes(16).toString('hex');
}

const app = next({ dev, hostname: '0.0.0.0', port });
const handle = app.getRequestHandler();

app.prepare().then(() => {
  // HTTP server
  const server = createServer((req, res) => {
    handle(req, res);
  });

  initWebSocket(server);

  server.listen(port, '0.0.0.0', () => {
    const token = getToken();
    console.log(`\n  Voice Claude Controller`);
    console.log(`  ──────────────────────`);
    console.log(`  Local:  http://localhost:${port}?token=${token}`);
  });

  // HTTPS server (for Tailscale)
  const certPath = path.join(process.cwd(), '.data', 'pauls-macbook-neo.tail2714e4.ts.net.crt');
  const keyPath = path.join(process.cwd(), '.data', 'pauls-macbook-neo.tail2714e4.ts.net.key');

  if (fs.existsSync(certPath) && fs.existsSync(keyPath)) {
    const httpsServer = createHttpsServer(
      {
        cert: fs.readFileSync(certPath),
        key: fs.readFileSync(keyPath),
      },
      (req, res) => {
        handle(req, res);
      }
    );

    initWebSocket(httpsServer);

    httpsServer.listen(httpsPort, '0.0.0.0', () => {
      const token = getToken();
      console.log(`  HTTPS:  https://pauls-macbook-neo.tail2714e4.ts.net:${httpsPort}?token=${token}`);
    });
  }

  console.log('');
});
