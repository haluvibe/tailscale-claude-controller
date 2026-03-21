'use client';

import { useState, useCallback } from 'react';
import { useSocket } from '@/lib/useSocket';
import { ProjectList } from '@/components/ProjectList';
import { AgentList } from '@/components/AgentList';
import { TerminalView } from '@/components/TerminalView';
import './globals.css';

export default function Home() {
  const { projects, sessions, connected, basePath, send, verifyPin } = useSocket();
  const [activeProjectId, setActiveProjectId] = useState<string | null>(null);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);

  const activeProject = projects.find(p => p.id === activeProjectId);
  const activeSession = sessions.find(s => s.id === activeSessionId);
  const projectSessions = activeProjectId
    ? sessions.filter(s => s.projectId === activeProjectId)
    : [];

  // If active items were removed, navigate back
  if (activeProjectId && !activeProject) {
    setActiveProjectId(null);
    setActiveSessionId(null);
  }
  if (activeSessionId && !activeSession) {
    setActiveSessionId(null);
  }

  const handleSelectProject = useCallback(async (projectId: string) => {
    const unlocked = JSON.parse(localStorage.getItem('unlockedProjects') || '{}');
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
      localStorage.setItem('unlockedProjects', JSON.stringify(unlocked));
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
          onBack={() => setActiveSessionId(null)}
          onKill={() => send({ type: 'killSession', sessionId: activeSessionId })}
          onRemove={() => { send({ type: 'removeSession', sessionId: activeSessionId }); setActiveSessionId(null); }}
          onRename={(name) => send({ type: 'renameSession', sessionId: activeSessionId, name })}
          onRestart={() => send({ type: 'restartSession', sessionId: activeSessionId })}
          sendWs={send}
        />
      ) : activeProjectId && activeProject ? (
        <AgentList
          project={activeProject}
          sessions={projectSessions}
          onSelect={(id) => setActiveSessionId(id)}
          onNew={(sessionType: 'agent' | 'terminal') => send({ type: 'newSession', projectId: activeProjectId, sessionType })}
          onBack={() => setActiveProjectId(null)}
        />
      ) : (
        <ProjectList
          projects={projects}
          sessions={sessions}
          basePath={basePath}
          onSelect={handleSelectProject}
          onAddProject={handleAddProject}
          onRemoveProject={handleRemoveProject}
          onNpmInstall={() => send({ type: 'npmInstall' })}
          onRestartServer={() => send({ type: 'restartServer' })}
        />
      )}
    </div>
  );
}
