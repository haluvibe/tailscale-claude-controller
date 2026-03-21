import fs from 'fs';
import path from 'path';

const DATA_DIR = path.join(process.cwd(), '.data');
const PROJECTS_FILE = path.join(DATA_DIR, 'projects.json');
const SESSIONS_DIR = path.join(DATA_DIR, 'sessions');

interface PersistedProject {
  id: string;
  name: string;
  path: string;
  pin: string;
}

interface PersistedSessionMeta {
  id: string;
  name: string;
  projectId: string;
  sessionType?: 'agent' | 'terminal';
  claudeSessionId?: string;
}

function ensureDirs() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.mkdirSync(SESSIONS_DIR, { recursive: true });
}

export function saveProjects(projects: PersistedProject[]): void {
  ensureDirs();
  fs.writeFileSync(PROJECTS_FILE, JSON.stringify(projects, null, 2));
}

export function loadProjects(): PersistedProject[] {
  try {
    const data = fs.readFileSync(PROJECTS_FILE, 'utf-8');
    return JSON.parse(data);
  } catch {
    return [];
  }
}

function sessionFile(sessionId: string): string {
  return path.join(SESSIONS_DIR, `${sessionId}.json`);
}

export function saveSessionMeta(session: PersistedSessionMeta): void {
  ensureDirs();
  fs.writeFileSync(sessionFile(session.id), JSON.stringify(session, null, 2));
}

export function loadAllSessionMeta(): PersistedSessionMeta[] {
  try {
    const files = fs.readdirSync(SESSIONS_DIR).filter(f => f.endsWith('.json'));
    return files.map(f => {
      const data = fs.readFileSync(path.join(SESSIONS_DIR, f), 'utf-8');
      return JSON.parse(data);
    });
  } catch {
    return [];
  }
}

export function deleteSessionFile(sessionId: string): void {
  try {
    fs.unlinkSync(sessionFile(sessionId));
  } catch {
    // file may not exist
  }
}
