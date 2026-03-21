import { WebSocketServer, WebSocket } from 'ws';
import { IncomingMessage } from 'http';
import path from 'path';
import { spawn } from 'child_process';
import { sessionManager } from './sessionManager';

const BASE_PATH = path.dirname(process.cwd());

let wss: WebSocketServer | null = null;
const TOKEN = process.env.AUTH_TOKEN || 'dev';

// Track which sessions each client is subscribed to
const clientSessions = new Map<WebSocket, Set<string>>();

export function getToken(): string {
  return TOKEN;
}

export function initWebSocket(server: ReturnType<typeof import('http').createServer>) {
  const isFirst = !wss;
  if (!wss) {
    wss = new WebSocketServer({ noServer: true });
  }

  server.on('upgrade', (req: IncomingMessage, socket, head) => {
    const url = new URL(req.url || '/', `http://${req.headers.host}`);

    if (url.pathname !== '/ws') return;

    if (url.searchParams.get('token') !== TOKEN) {
      socket.destroy();
      return;
    }
    wss!.handleUpgrade(req, socket, head, (ws) => {
      wss!.emit('connection', ws, req);
    });
  });

  if (isFirst) {
    wss.on('connection', (ws, req) => {
      const clientIp = req.headers['x-forwarded-for']?.toString().split(',')[0]?.trim()
        || req.socket.remoteAddress || 'unknown';
      (ws as WebSocket & { clientIp: string }).clientIp = clientIp;

      clientSessions.set(ws, new Set());

      sendState(ws);

      ws.on('message', (data) => {
        try {
          const msg = JSON.parse(data.toString());
          handleMessage(msg, ws);
        } catch {}
      });

      ws.on('close', () => {
        clientSessions.delete(ws);
      });
    });

    // Forward terminal output to subscribed clients
    sessionManager.on('terminalOutput', (sessionId: string, data: string) => {
      if (!wss) return;
      const payload = JSON.stringify({ type: 'terminalOutput', sessionId, data });
      for (const ws of wss.clients) {
        const subs = clientSessions.get(ws);
        if (subs?.has(sessionId) && ws.readyState === WebSocket.OPEN) {
          ws.send(payload);
        }
      }
    });

    // Broadcast state updates (session list changes, status changes)
    sessionManager.on('update', broadcast);

    console.log(`  WebSocket server initialized`);
    console.log(`  Auth token: ${TOKEN}`);
  }
}

function handleMessage(msg: { type: string; [key: string]: unknown }, ws: WebSocket) {
  switch (msg.type) {
    case 'addProject':
      sessionManager.addProject(msg.name as string, msg.path as string, msg.pin as string);
      break;
    case 'verifyPin': {
      const clientIp = (ws as WebSocket & { clientIp: string }).clientIp;
      const result = sessionManager.verifyPin(msg.projectId as string, msg.pin as string, clientIp);
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({
          type: 'pinResult',
          projectId: msg.projectId,
          ok: result === true,
          rateLimited: result === 'rate_limited',
          locked: result === 'locked',
        }));
      }
      break;
    }
    case 'removeProject':
      sessionManager.removeProject(msg.projectId as string);
      break;
    case 'newSession':
      console.log(`  newSession: projectId=${msg.projectId}, sessionType=${msg.sessionType}`);
      sessionManager.createSession(msg.projectId as string, (msg.sessionType as 'agent' | 'terminal') || 'agent');
      break;
    case 'terminalInput':
      sessionManager.writeToSession(msg.sessionId as string, msg.data as string);
      break;
    case 'terminalResize':
      sessionManager.resizeSession(msg.sessionId as string, msg.cols as number, msg.rows as number);
      break;
    case 'subscribeSession': {
      const subs = clientSessions.get(ws);
      if (subs) {
        subs.add(msg.sessionId as string);
        // Send buffer for catch-up
        const buffer = sessionManager.getSessionBuffer(msg.sessionId as string);
        if (buffer && ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'terminalOutput', sessionId: msg.sessionId, data: buffer }));
        }
      }
      break;
    }
    case 'unsubscribeSession': {
      const subs = clientSessions.get(ws);
      if (subs) {
        subs.delete(msg.sessionId as string);
      }
      break;
    }
    case 'restartSession':
      sessionManager.restartSession(msg.sessionId as string);
      break;
    case 'killSession':
      sessionManager.killSession(msg.sessionId as string);
      break;
    case 'removeSession':
      sessionManager.removeSession(msg.sessionId as string);
      break;
    case 'renameSession':
      sessionManager.renameSession(msg.sessionId as string, msg.name as string);
      break;
    case 'npmInstall':
      console.log('  npm install requested via WebSocket');
      ws.send(JSON.stringify({ type: 'npmInstallStatus', status: 'running' }));
      {
        const child = spawn('npm', ['install'], { cwd: process.cwd(), stdio: ['ignore', 'pipe', 'pipe'] });
        let output = '';
        child.stdout.on('data', (data: Buffer) => { output += data.toString(); });
        child.stderr.on('data', (data: Buffer) => { output += data.toString(); });
        child.on('close', (code: number | null) => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({
              type: 'npmInstallStatus',
              status: code === 0 ? 'success' : 'error',
              output: output.slice(-2000),
            }));
          }
        });
      }
      break;
    case 'restartServer':
      console.log('  Server restart requested via WebSocket');
      // Broadcast a restart notice, then exit. The wrapper script will restart us.
      if (wss) {
        for (const client of wss.clients) {
          if (client.readyState === WebSocket.OPEN) {
            client.send(JSON.stringify({ type: 'serverRestarting' }));
          }
        }
      }
      setTimeout(() => process.exit(0), 500);
      break;
  }
}

function sendState(ws: WebSocket) {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({
      type: 'state',
      projects: sessionManager.serializeProjects(),
      sessions: sessionManager.serializeSessions(),
      basePath: BASE_PATH,
    }));
  }
}

function broadcast() {
  if (!wss) return;
  for (const ws of wss.clients) {
    sendState(ws);
  }
}
