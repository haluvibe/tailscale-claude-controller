'use client';

import { useEffect, useRef, useState, useCallback } from 'react';
import type { SessionData, ProjectData, WsMessage } from './types';

type PinCallback = (result: true | false | 'rate_limited' | 'locked') => void;

// HIGH: client-event-listeners — typed event bus replaces global CustomEvent dispatch.
// Components subscribe directly by session/event type instead of filtering all window events.
type TerminalOutputHandler = (sessionId: string, data: string) => void;
type NpmInstallHandler = (status: string, output?: string) => void;

const terminalOutputListeners = new Set<TerminalOutputHandler>();
const npmInstallListeners = new Set<NpmInstallHandler>();

export function onTerminalOutput(handler: TerminalOutputHandler): () => void {
  terminalOutputListeners.add(handler);
  return () => { terminalOutputListeners.delete(handler); };
}

export function onNpmInstallStatus(handler: NpmInstallHandler): () => void {
  npmInstallListeners.add(handler);
  return () => { npmInstallListeners.delete(handler); };
}

export function useSocket() {
  const [projects, setProjects] = useState<ProjectData[]>([]);
  const [sessions, setSessions] = useState<SessionData[]>([]);
  const [connected, setConnected] = useState(false);
  const [basePath, setBasePath] = useState('');
  const wsRef = useRef<WebSocket | null>(null);
  const reconnectRef = useRef<ReturnType<typeof setTimeout>>(undefined);
  const pinCallbacksRef = useRef(new Map<string, PinCallback>());

  const getToken = useCallback(() => {
    if (typeof window === 'undefined') return '';
    return new URLSearchParams(window.location.search).get('token') || '';
  }, []);

  const connect = useCallback(() => {
    const token = getToken();
    if (!token) return;

    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${proto}//${window.location.host}/ws?token=${token}`);
    wsRef.current = ws;

    ws.onopen = () => setConnected(true);

    ws.onmessage = (e) => {
      const msg: WsMessage = JSON.parse(e.data);
      if (msg.type === 'state') {
        if (msg.projects) setProjects(msg.projects);
        if (msg.sessions) setSessions(msg.sessions as SessionData[]);
        if (msg.basePath) setBasePath(msg.basePath);
      } else if (msg.type === 'pinResult' && msg.projectId) {
        const cb = pinCallbacksRef.current.get(msg.projectId);
        if (cb) {
          cb(msg.locked ? 'locked' : msg.rateLimited ? 'rate_limited' : !!msg.ok);
          pinCallbacksRef.current.delete(msg.projectId);
        }
      } else if (msg.type === 'npmInstallStatus') {
        for (const handler of npmInstallListeners) {
          handler(msg.status as string, msg.output as string | undefined);
        }
      } else if (msg.type === 'terminalOutput') {
        for (const handler of terminalOutputListeners) {
          handler(msg.sessionId as string, msg.data as string);
        }
      }
    };

    ws.onclose = () => {
      setConnected(false);
      reconnectRef.current = setTimeout(connect, 2000);
    };

    ws.onerror = () => ws.close();
  }, [getToken]);

  useEffect(() => {
    connect();
    return () => {
      clearTimeout(reconnectRef.current);
      wsRef.current?.close();
    };
  }, [connect]);

  const send = useCallback((msg: Record<string, unknown>) => {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify(msg));
    }
  }, []);

  const verifyPin = useCallback((projectId: string, pin: string): Promise<true | false | 'rate_limited' | 'locked'> => {
    return new Promise((resolve) => {
      pinCallbacksRef.current.set(projectId, resolve);
      send({ type: 'verifyPin', projectId, pin });
      setTimeout(() => {
        if (pinCallbacksRef.current.has(projectId)) {
          pinCallbacksRef.current.delete(projectId);
          resolve(false);
        }
      }, 5000);
    });
  }, [send]);

  return { projects, sessions, connected, basePath, send, verifyPin };
}
