export interface SessionData {
  id: string;
  name: string;
  status: 'active' | 'dead';
  projectId: string;
  sessionType: 'agent' | 'terminal';
  agentBusy: boolean;
}

export interface ProjectData {
  id: string;
  name: string;
  path: string;
}

export interface WsMessage {
  type: string;
  projects?: ProjectData[];
  sessions?: SessionData[];
  sessionId?: string;
  projectId?: string;
  text?: string;
  name?: string;
  path?: string;
  pin?: string;
  basePath?: string;
  approved?: boolean;
  ok?: boolean;
  rateLimited?: boolean;
  locked?: boolean;
  sessionType?: 'agent' | 'terminal';
  data?: string;
  cols?: number;
  rows?: number;
  status?: string;
  output?: string;
}
