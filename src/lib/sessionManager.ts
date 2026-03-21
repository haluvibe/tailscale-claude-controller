import { EventEmitter } from 'events';
import crypto from 'crypto';
import fs from 'fs';
import * as pty from 'node-pty';
import { saveProjects, loadProjects, saveSessionMeta, loadAllSessionMeta, deleteSessionFile } from './persistence';

export interface Project {
  id: string;
  name: string;
  path: string;
  pin: string;
}

export type SessionType = 'agent' | 'terminal';

export interface Session {
  id: string;
  name: string;
  projectId: string;
  sessionType: SessionType;
  pty: pty.IPty | null;
  buffer: string;
  status: 'active' | 'dead';
  agentBusy: boolean;
  busyTimer: ReturnType<typeof setTimeout> | null;
  claudeSessionId?: string;
}

const MAX_BUFFER = 100_000; // Keep last 100KB of terminal output per session
const BUSY_TIMEOUT = 3000; // 3s of silence = agent idle
// MEDIUM: js-hoist-regexp — hoisted out of the per-chunk callback
const PROMPT_RE = /[❯>]\s*$/;


let nextSessionId = 1;
let nextProjectId = 1;

class SessionManager extends EventEmitter {
  private projects = new Map<string, Project>();
  private sessions = new Map<string, Session>();
  private persistTimer: ReturnType<typeof setTimeout> | null = null;

  override emit(eventName: string | symbol, ...args: unknown[]): boolean {
    const result = super.emit(eventName, ...args);
    if (eventName === 'update') {
      this.schedulePersist();
    }
    return result;
  }

  // --- Persistence ---

  private schedulePersist(): void {
    if (this.persistTimer) return;
    this.persistTimer = setTimeout(() => {
      this.persistTimer = null;
      this.persistNow();
    }, 500);
  }

  private persistNow(): void {
    saveProjects(this.allProjects);
    for (const session of this.sessions.values()) {
      saveSessionMeta({
        id: session.id,
        name: session.name,
        projectId: session.projectId,
        sessionType: session.sessionType,
        claudeSessionId: session.claudeSessionId,
      });
    }
  }

  loadFromDisk(): void {
    const projects = loadProjects();
    for (const p of projects) {
      this.projects.set(p.id, p);
      const num = parseInt(p.id);
      if (num >= nextProjectId) nextProjectId = num + 1;
    }

    const sessions = loadAllSessionMeta();
    for (const s of sessions) {
      if (!this.projects.has(s.projectId)) continue;
      this.sessions.set(s.id, {
        id: s.id,
        name: s.name,
        projectId: s.projectId,
        sessionType: s.sessionType || 'agent',
        pty: null,
        buffer: '',
        status: 'dead',
        agentBusy: false,
        busyTimer: null,
        claudeSessionId: s.claudeSessionId || ((s.sessionType || 'agent') === 'agent' ? crypto.randomUUID() : undefined),
      });
      const num = parseInt(s.id);
      if (num >= nextSessionId) nextSessionId = num + 1;
    }

    if (projects.length > 0) {
      console.log(`  Restored ${projects.length} project(s) and ${sessions.length} session(s) from disk`);
    }
  }

  // === PROJECTS ===

  get allProjects(): Project[] {
    return Array.from(this.projects.values());
  }

  addProject(name: string, projectPath: string, pin: string): Project {
    for (const p of this.projects.values()) {
      if (p.path === projectPath) return p;
    }
    if (!fs.existsSync(projectPath)) {
      fs.mkdirSync(projectPath, { recursive: true });
    }
    const id = String(nextProjectId++);
    const project: Project = { id, name, path: projectPath, pin };
    this.projects.set(id, project);
    this.emit('update');
    return project;
  }

  private pinAttempts = new Map<string, { timestamp: number; count: number }>();
  private lockedIps = new Set<string>();

  verifyPin(projectId: string, pin: string, clientId?: string): boolean | 'rate_limited' | 'locked' {
    const ip = clientId || 'unknown';
    const key = `${ip}:${projectId}`;

    if (this.lockedIps.has(ip)) return 'locked';

    const attempt = this.pinAttempts.get(key);
    if (attempt && Date.now() - attempt.timestamp < 30000) return 'rate_limited';

    const project = this.projects.get(projectId);
    if (!project) return false;

    if (project.pin === pin) {
      this.pinAttempts.delete(key);
      return true;
    }

    const newCount = (attempt?.count || 0) + 1;
    this.pinAttempts.set(key, { timestamp: Date.now(), count: newCount });

    if (newCount >= 10) {
      this.lockedIps.add(ip);
      console.log(`  LOCKED IP: ${ip} after ${newCount} failed PIN attempts`);
      return 'locked';
    }

    return false;
  }

  removeProject(projectId: string): void {
    const project = this.projects.get(projectId);
    for (const s of this.sessions.values()) {
      if (s.projectId === projectId) {
        this.removeSession(s.id);
      }
    }
    if (project && fs.existsSync(project.path)) {
      fs.rmSync(project.path, { recursive: true, force: true });
    }
    this.projects.delete(projectId);
    this.emit('update');
  }

  getProjectSessions(projectId: string): Session[] {
    return Array.from(this.sessions.values()).filter(s => s.projectId === projectId);
  }

  // === SESSIONS ===

  get allSessions(): Session[] {
    return Array.from(this.sessions.values());
  }

  serializeProjects() {
    return this.allProjects.map(p => ({
      id: p.id,
      name: p.name,
      path: p.path,
    }));
  }

  serializeSessions() {
    return this.allSessions.map(s => ({
      id: s.id,
      name: s.name,
      status: s.status,
      projectId: s.projectId,
      sessionType: s.sessionType,
      agentBusy: s.agentBusy,
    }));
  }

  createSession(projectId: string, sessionType: SessionType = 'agent'): Session | null {
    const project = this.projects.get(projectId);
    if (!project) return null;

    const id = String(nextSessionId++);
    const sessionCount = this.getProjectSessions(projectId).length;
    const label = sessionType === 'terminal' ? 'Terminal' : 'Agent';
    const session: Session = {
      id,
      name: `${label} ${sessionCount + 1}`,
      projectId,
      sessionType,
      pty: null,
      buffer: '',
      status: 'dead',
      agentBusy: false,
      busyTimer: null,
      claudeSessionId: sessionType === 'agent' ? crypto.randomUUID() : undefined,
    };
    this.sessions.set(id, session);

    // Spawn the PTY immediately
    this.spawnPty(session);

    this.emit('update');
    return session;
  }

  private spawnPty(session: Session, isRestart = false): void {
    const project = this.projects.get(session.projectId);
    if (!project) return;

    let cmd: { file: string; args: string[] };
    if (session.sessionType === 'terminal') {
      cmd = { file: process.env.SHELL || '/bin/zsh', args: [] };
    } else {
      const args = ['--chrome', '--dangerously-skip-permissions'];
      if (isRestart && session.claudeSessionId) {
        // Resume this specific Claude Code conversation
        args.push('--resume', session.claudeSessionId);
        console.log(`  Resuming Claude session ${session.claudeSessionId} for agent ${session.id}`);
      } else if (session.claudeSessionId) {
        // First spawn with a pre-assigned session ID
        args.push('--session-id', session.claudeSessionId);
        console.log(`  Starting Claude session ${session.claudeSessionId} for agent ${session.id}`);
      }
      cmd = { file: 'claude', args };
    }

    const term = pty.spawn(cmd.file, cmd.args, {
      name: 'xterm-256color',
      cols: 80,
      rows: 24,
      cwd: project.path,
      env: { ...process.env, TERM: 'xterm-256color' } as Record<string, string>,
    });

    const previousPty = session.pty;
    session.pty = term;
    session.status = 'active';
    session.buffer = '';

    // Kill the old pty after assigning the new one so onExit can distinguish stale exits
    if (previousPty) {
      previousPty.kill();
    }

    // Auto-send "what does this repo do?" for new agent sessions
    if (!isRestart && session.sessionType === 'agent') {
      let initBuffer = '';
      let sent = false;
      const sendInit = () => {
        if (sent) return;
        sent = true;
        dispose.dispose();
        setTimeout(() => {
          term.write('what does this repo do?\n');
        }, 300);
      };
      const dispose = term.onData((chunk: string) => {
        initBuffer += chunk;
        // Wait for Claude Code's initial prompt (the ❯ or > character)
        if (PROMPT_RE.test(initBuffer.slice(-20))) {
          sendInit();
        }
      });
      // Fallback: if we don't detect the prompt within 10s, send anyway
      setTimeout(() => {
        sendInit();
      }, 10000);
    }

    term.onData((data: string) => {
      // Append to buffer (trim if too large)
      session.buffer += data;
      if (session.buffer.length > MAX_BUFFER) {
        session.buffer = session.buffer.slice(-MAX_BUFFER);
      }
      // Emit terminal output event for WebSocket forwarding
      this.emit('terminalOutput', session.id, data);

      // Track agent activity: output means the agent is working
      const wasBusy = session.agentBusy;
      session.agentBusy = true;
      if (session.busyTimer) clearTimeout(session.busyTimer);
      session.busyTimer = setTimeout(() => {
        session.agentBusy = false;
        session.busyTimer = null;
        this.emit('update');
      }, BUSY_TIMEOUT);
      if (!wasBusy) this.emit('update');
    });

    term.onExit(() => {
      // Ignore exit from a stale pty (e.g. after restart spawned a new one)
      if (session.pty !== term) return;
      session.pty = null;
      this.sessions.delete(session.id);
      deleteSessionFile(session.id);
      this.emit('update');
    });
  }

  writeToSession(sessionId: string, data: string): void {
    const session = this.sessions.get(sessionId);
    if (!session?.pty) return;
    session.pty.write(data);
  }

  resizeSession(sessionId: string, cols: number, rows: number): void {
    const session = this.sessions.get(sessionId);
    if (!session?.pty) return;
    try {
      session.pty.resize(cols, rows);
    } catch {
      // ignore resize errors
    }
  }

  getSessionBuffer(sessionId: string): string {
    const session = this.sessions.get(sessionId);
    return session?.buffer || '';
  }

  restartSession(sessionId: string): void {
    const session = this.sessions.get(sessionId);
    if (!session) return;
    this.spawnPty(session, true);
    this.emit('update');
  }

  killSession(sessionId: string): void {
    const session = this.sessions.get(sessionId);
    if (!session) return;
    if (session.pty) {
      session.pty.kill();
      session.pty = null;
    }
    if (session.busyTimer) {
      clearTimeout(session.busyTimer);
      session.busyTimer = null;
    }
    session.agentBusy = false;
    session.status = 'dead';
    this.emit('update');
  }

  removeSession(sessionId: string): void {
    this.killSession(sessionId);
    this.sessions.delete(sessionId);
    deleteSessionFile(sessionId);
    this.emit('update');
  }

  renameSession(sessionId: string, name: string): void {
    const session = this.sessions.get(sessionId);
    if (session) {
      session.name = name;
      this.emit('update');
    }
  }

  dispose(): void {
    for (const session of this.sessions.values()) {
      if (session.pty) {
        session.pty.kill();
      }
    }
    this.sessions.clear();
  }
}

// Singleton
const globalForMgr = globalThis as unknown as { sessionManager?: SessionManager };
export const sessionManager = globalForMgr.sessionManager ?? new SessionManager();
if (!globalForMgr.sessionManager) {
  globalForMgr.sessionManager = sessionManager;
  sessionManager.loadFromDisk();
  if (sessionManager.allProjects.length === 0) {
    sessionManager.addProject('voice-claude-controller', process.cwd(), '574857');
    sessionManager.addProject('test-agent', '/Users/paul/repositories/test-agent', '666333');
  }
}
