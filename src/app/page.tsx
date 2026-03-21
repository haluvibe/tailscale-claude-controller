'use client';

import { useState, useCallback, useMemo, useEffect } from 'react';
import dynamic from 'next/dynamic';
import { useSocket } from '@/lib/useSocket';
import { ProjectList } from '@/components/ProjectList';
import { AgentList } from '@/components/AgentList';
import './globals.css';

// CRITICAL: bundle-dynamic-imports — TerminalView pulls in @xterm/xterm (~300KB).
// Only load it when a session is actually selected.
const TerminalView = dynamic(
  () => import('@/components/TerminalView').then(m => ({ default: m.TerminalView })),
  { ssr: false }
);

const UNLOCKED_KEY = 'unlockedProjects_v1';

export default function Home() {
  const { projects, sessions, connected, basePath, send, verifyPin } = useSocket();
  const [activeProjectId, setActiveProjectId] = useState<string | null>(null);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);

  const activeProject = projects.find(p => p.id === activeProjectId);
  const activeSession = sessions.find(s => s.id === activeSessionId);

  // HIGH: memoize filtered sessions to give AgentList a stable reference
  const projectSessions = useMemo(
    () => activeProjectId ? sessions.filter(s => s.projectId === activeProjectId) : [],
    [sessions, activeProjectId]
  );

  // CRITICAL: rerender-derived-state-no-effect — move render-time setState into an effect
  useEffect(() => {
    if (activeProjectId && !projects.some(p => p.id === activeProjectId)) {
      setActiveProjectId(null);
      setActiveSessionId(null);
    } else if (activeSessionId && !sessions.some(s => s.id === activeSessionId)) {
      setActiveSessionId(null);
    }
  }, [projects, sessions, activeProjectId, activeSessionId]);

  // CRITICAL: rerender-no-inline-components — stable callbacks via useCallback
  const handleSelectProject = useCallback(async (projectId: string) => {
    const unlocked = JSON.parse(localStorage.getItem(UNLOCKED_KEY) || '{}');
    if (unlocked[projectId]) {
      setActiveProjectId(projectId);
      return;
    }

    const pin = prompt('Enter PIN for this project:');
    if (!pin) return;
    const result = await verifyPin(projectId, pin);
    if (result === 'locked') {
      alert('Access blocked. Too many failed attempts. Restart the server to unblock.');
    } else if (result === 'rate_limited') {
      alert('Too many attempts. Wait 30 seconds.');
    } else if (result === true) {
      unlocked[projectId] = true;
      localStorage.setItem(UNLOCKED_KEY, JSON.stringify(unlocked));
      setActiveProjectId(projectId);
    } else {
      alert('Incorrect PIN. Wait 30 seconds before trying again.');
    }
  }, [verifyPin]);

  const handleAddProject = useCallback((name: string, path: string, pin: string) => {
    send({ type: 'addProject', name, path, pin });
  }, [send]);

  const handleRemoveProject = useCallback((projectId: string) => {
    send({ type: 'removeProject', projectId });
  }, [send]);

  const handleBack = useCallback(() => setActiveSessionId(null), []);

  const handleKill = useCallback(() => {
    if (activeSessionId) send({ type: 'killSession', sessionId: activeSessionId });
  }, [send, activeSessionId]);

  const handleRemoveSession = useCallback(() => {
    if (activeSessionId) {
      send({ type: 'removeSession', sessionId: activeSessionId });
      setActiveSessionId(null);
    }
  }, [send, activeSessionId]);

  const handleRename = useCallback((name: string) => {
    if (activeSessionId) send({ type: 'renameSession', sessionId: activeSessionId, name });
  }, [send, activeSessionId]);

  const handleRestart = useCallback(() => {
    if (activeSessionId) send({ type: 'restartSession', sessionId: activeSessionId });
  }, [send, activeSessionId]);

  const handleSelectSession = useCallback((id: string) => setActiveSessionId(id), []);

  const handleNewSession = useCallback((sessionType: 'agent' | 'terminal') => {
    if (activeProjectId) send({ type: 'newSession', projectId: activeProjectId, sessionType });
  }, [send, activeProjectId]);

  const handleBackToProjects = useCallback(() => setActiveProjectId(null), []);

  const handleRemoveAgentSession = useCallback((id: string) => {
    send({ type: 'removeSession', sessionId: id });
  }, [send]);

  const handleNpmInstall = useCallback(() => send({ type: 'npmInstall' }), [send]);

  const handleRestartServer = useCallback(() => send({ type: 'restartServer' }), [send]);

  return (
    <div style={{ height: '100%', position: 'relative' }}>
      {!connected && (
        <div style={{
          background: 'var(--red)',
          color: '#fff',
          fontSize: 12,
          textAlign: 'center',
          padding: '6px 16px',
          fontWeight: 600,
        }}>
          Reconnecting...
        </div>
      )}

      {activeSessionId && activeSession ? (
        <TerminalView
          session={activeSession}
          onBack={handleBack}
          onKill={handleKill}
          onRemove={handleRemoveSession}
          onRename={handleRename}
          onRestart={handleRestart}
          sendWs={send}
        />
      ) : activeProjectId && activeProject ? (
        <AgentList
          project={activeProject}
          sessions={projectSessions}
          onSelect={handleSelectSession}
          onNew={handleNewSession}
          onBack={handleBackToProjects}
          onRemove={handleRemoveAgentSession}
        />
      ) : (
        <ProjectList
          projects={projects}
          sessions={sessions}
          basePath={basePath}
          onSelect={handleSelectProject}
          onAddProject={handleAddProject}
          onRemoveProject={handleRemoveProject}
          onNpmInstall={handleNpmInstall}
          onRestartServer={handleRestartServer}
        />
      )}
    </div>
  );
}
