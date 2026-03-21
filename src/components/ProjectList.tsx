'use client';

import { useState, useEffect } from 'react';
import type { ProjectData, SessionData } from '@/lib/types';
import { onNpmInstallStatus } from '@/lib/useSocket';
import styles from './ProjectList.module.css';
import packageJson from '../../package.json';

interface Props {
  projects: ProjectData[];
  sessions: SessionData[];
  basePath: string;
  onSelect: (projectId: string) => void;
  onAddProject: (name: string, path: string, pin: string) => void;
  onRemoveProject: (projectId: string) => void;
  onNpmInstall: () => void;
  onRestartServer: () => void;
}

export function ProjectList({ projects, sessions, basePath, onSelect, onAddProject, onRemoveProject, onNpmInstall, onRestartServer }: Props) {
  const [npmStatus, setNpmStatus] = useState<'idle' | 'running' | 'success' | 'error'>('idle');

  useEffect(() => {
    return onNpmInstallStatus((status) => {
      setNpmStatus(status as 'idle' | 'running' | 'success' | 'error');
      if (status === 'success' || status === 'error') {
        setTimeout(() => setNpmStatus('idle'), 3000);
      }
    });
  }, []);
  function handleAdd() {
    const name = prompt(`Folder name (will be created under ${basePath}/):`);
    if (!name) return;
    const pin = prompt('Set a PIN for this project:');
    if (!pin) return;
    const fullPath = `${basePath}/${name}`;
    onAddProject(name, fullPath, pin);
  }

  return (
    <div className={styles.container}>
      <div className={styles.header}>
        <h1>Projects <span style={{ fontSize: 12, fontWeight: 400, opacity: 0.5 }}>v{packageJson.version}</span></h1>
        <button className={styles.addBtn} onClick={handleAdd} aria-label="Add project">+</button>
      </div>

      <div className={styles.list}>
        {projects.length === 0 ? (
          <div className={styles.empty}>
            <div className={styles.emptyIcon}>&#x1F4C1;</div>
            <p>No projects yet.<br />Tap + to add a project directory.</p>
          </div>
        ) : (
          projects.map(p => {
            const projectSessions = sessions.filter(s => s.projectId === p.id);
            const activeCount = projectSessions.filter(s => s.status === 'active' && s.agentBusy).length;
            const totalCount = projectSessions.length;

            return (
              <div
                key={p.id}
                className={styles.item}
                onClick={() => onSelect(p.id)}
              >
                <div className={styles.icon}>&#x1F4C2;</div>
                <div className={styles.info}>
                  <div className={styles.name}>{p.name}</div>
                  <div className={styles.path}>{p.path}</div>
                </div>
                <div className={styles.badge}>
                  {activeCount > 0 && (
                    <span className={styles.activeBadge}>{activeCount} working</span>
                  )}
                  {totalCount > 0 && activeCount === 0 && (
                    <span className={styles.countBadge}>{totalCount} agent{totalCount !== 1 ? 's' : ''}</span>
                  )}
                </div>
                <button
                  className={styles.deleteBtn}
                  aria-label={`Delete project ${p.name}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (confirm(`Delete project "${p.name}" and all its files?`)) {
                      onRemoveProject(p.id);
                    }
                  }}
                >
                  &#x1F5D1;
                </button>
              </div>
            );
          })
        )}
      </div>

      <div className={styles.btnGroup}>
        <button
          className={styles.restartBtn}
          disabled={npmStatus === 'running'}
          onClick={() => {
            onNpmInstall();
            setNpmStatus('running');
          }}
        >
          {npmStatus === 'running' ? 'Installing\u2026' : npmStatus === 'success' ? 'Installed!' : npmStatus === 'error' ? 'Install Failed' : 'npm install'}
        </button>
        <button
          className={styles.restartBtn}
          onClick={() => {
            if (confirm('Restart the server? All active sessions will be terminated.')) {
              onRestartServer();
            }
          }}
        >
          &#x21bb; Restart Server
        </button>
      </div>
    </div>
  );
}
