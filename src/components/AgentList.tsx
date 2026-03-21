'use client';

import { useState } from 'react';
import type { SessionData, ProjectData } from '@/lib/types';
import styles from './AgentList.module.css';
import packageJson from '../../package.json';

interface Props {
  project: ProjectData;
  sessions: SessionData[];
  onSelect: (id: string) => void;
  onNew: (sessionType: 'agent' | 'terminal') => void;
  onBack: () => void;
  onRemove?: (sessionId: string) => void;
}

function statusLabel(status: string, agentBusy: boolean): string {
  if (status === 'dead') return 'Stopped';
  return agentBusy ? 'Working' : 'Idle';
}

export function AgentList({ project, sessions, onSelect, onNew, onBack, onRemove }: Props) {
  const [showNewMenu, setShowNewMenu] = useState(false);

  return (
    <div className={styles.container}>
      <div className={styles.header}>
        <button className={styles.backBtn} onClick={onBack} aria-label="Back to projects">&larr;</button>
        <div className={styles.headerInfo}>
          <h1>{project.name} <span style={{ fontSize: 12, fontWeight: 400, opacity: 0.5 }}>v{packageJson.version}</span></h1>
          <div className={styles.headerPath}>{project.path}</div>
        </div>
        <div style={{ position: 'relative' }}>
          <button className={styles.newBtn} onClick={() => setShowNewMenu(!showNewMenu)} aria-label="New session">+</button>
          {showNewMenu && (
            <>
              <div className={styles.menuOverlay} onClick={() => setShowNewMenu(false)} />
              <div className={styles.newMenu}>
                <button onClick={() => { setShowNewMenu(false); onNew('agent'); }}>
                  <span className={styles.newMenuIcon}>&#x1F916;</span>
                  <span>
                    <span className={styles.newMenuLabel}>Agent</span>
                    <span className={styles.newMenuDesc}>Claude Code session</span>
                  </span>
                </button>
                <button onClick={() => { setShowNewMenu(false); onNew('terminal'); }}>
                  <span className={styles.newMenuIcon}>&#x2328;</span>
                  <span>
                    <span className={styles.newMenuLabel}>Terminal</span>
                    <span className={styles.newMenuDesc}>Plain shell</span>
                  </span>
                </button>
              </div>
            </>
          )}
        </div>
      </div>

      <div className={styles.list}>
        {sessions.length === 0 ? (
          <div className={styles.empty}>
            <div className={styles.emptyIcon}>&#x1F916;</div>
            <p>No agents yet.<br />Tap + to start a new session.</p>
          </div>
        ) : (
          sessions.map(s => (
            <div
              key={s.id}
              className={styles.item}
              data-status={s.status === 'dead' ? 'dead' : s.agentBusy ? 'running' : 'idle'}
              onClick={() => onSelect(s.id)}
            >
              <div className={styles.avatar}>
                {s.sessionType === 'terminal' ? '\uD83D\uDCBB' : '\uD83E\uDD16'}
                <div className={styles.dot} />
              </div>
              <div className={styles.info}>
                <div className={styles.topRow}>
                  <span className={styles.name}>{s.name}</span>
                  <span className={styles.status}>{statusLabel(s.status, s.agentBusy)}</span>
                </div>
                <div className={styles.preview}>
                  {s.status === 'dead' ? 'Terminal stopped' : s.agentBusy ? 'Agent is working\u2026' : 'Waiting for input'}
                </div>
              </div>
              {onRemove && (
                <button
                  className={styles.deleteBtn}
                  onClick={(e) => { e.stopPropagation(); onRemove(s.id); }}
                  aria-label="Delete session"
                >
                  &times;
                </button>
              )}
            </div>
          ))
        )}
      </div>
    </div>
  );
}
