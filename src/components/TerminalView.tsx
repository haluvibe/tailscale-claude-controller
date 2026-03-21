'use client';

import { useEffect, useRef, useState, useCallback } from 'react';
import type { SessionData } from '@/lib/types';
import { onTerminalOutput } from '@/lib/useSocket';
import styles from './TerminalView.module.css';

interface Props {
  session: SessionData;
  onBack: () => void;
  onKill: () => void;
  onRemove: () => void;
  onRename: (name: string) => void;
  onRestart: () => void;
  sendWs: (msg: Record<string, unknown>) => void;
}

export function TerminalView({ session, onBack, onKill, onRemove, onRename, onRestart, sendWs }: Props) {
  const termContainerRef = useRef<HTMLDivElement>(null);
  const termRef = useRef<{ term: unknown; fitAddon: unknown } | null>(null);
  const [showMenu, setShowMenu] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const wsListenerRef = useRef<((e: MessageEvent) => void) | null>(null);
  const cancelledRef = useRef(false);

  // Initialize xterm
  useEffect(() => {
    let disposed = false;

    async function init() {
      const { Terminal } = await import('@xterm/xterm');
      const { FitAddon } = await import('@xterm/addon-fit');
      // Import xterm CSS
      await import('@xterm/xterm/css/xterm.css');

      if (disposed || !termContainerRef.current) return;

      const fitAddon = new FitAddon();
      const term = new Terminal({
        theme: {
          background: '#0a0c10',
          foreground: '#e8eaef',
          cursor: '#8b5cf6',
          cursorAccent: '#0a0c10',
          selectionBackground: 'rgba(139, 92, 246, 0.3)',
          black: '#0a0c10',
          red: '#f87171',
          green: '#34d399',
          yellow: '#fbbf24',
          blue: '#60a5fa',
          magenta: '#8b5cf6',
          cyan: '#22d3ee',
          white: '#e8eaef',
          brightBlack: '#6b7280',
          brightRed: '#fca5a5',
          brightGreen: '#6ee7b7',
          brightYellow: '#fde68a',
          brightBlue: '#93c5fd',
          brightMagenta: '#a78bfa',
          brightCyan: '#67e8f9',
          brightWhite: '#f9fafb',
        },
        fontFamily: "'SF Mono', 'Menlo', 'Cascadia Code', 'Consolas', monospace",
        fontSize: 13,
        lineHeight: 1.4,
        cursorBlink: true,
        scrollback: 10000,
        allowProposedApi: true,
      });

      term.loadAddon(fitAddon);
      term.open(termContainerRef.current);
      fitAddon.fit();

      // Touch scrolling for mobile — xterm doesn't handle it natively
      let touchStartY = 0;
      const el = termContainerRef.current;
      const onTouchStart = (e: TouchEvent) => {
        touchStartY = e.touches[0].clientY;
      };
      const onTouchMove = (e: TouchEvent) => {
        const dy = touchStartY - e.touches[0].clientY;
        touchStartY = e.touches[0].clientY;
        const lines = Math.round(dy / 20);
        if (lines !== 0) term.scrollLines(lines);
        e.preventDefault();
      };
      el.addEventListener('touchstart', onTouchStart, { passive: true });
      el.addEventListener('touchmove', onTouchMove, { passive: false });

      termRef.current = { term, fitAddon, touchCleanup: () => {
        el.removeEventListener('touchstart', onTouchStart);
        el.removeEventListener('touchmove', onTouchMove);
      }};

      // Send keystrokes to server
      term.onData((data: string) => {
        sendWs({ type: 'terminalInput', sessionId: session.id, data });
      });

      // Send resize events
      term.onResize(({ cols, rows }: { cols: number; rows: number }) => {
        sendWs({ type: 'terminalResize', sessionId: session.id, cols, rows });
      });

      // Subscribe to terminal output
      sendWs({ type: 'subscribeSession', sessionId: session.id });

      // Send initial resize
      sendWs({ type: 'terminalResize', sessionId: session.id, cols: term.cols, rows: term.rows });
    }

    init();

    // Handle window resize
    const handleResize = () => {
      if (termRef.current) {
        const { fitAddon } = termRef.current as { fitAddon: { fit: () => void } };
        fitAddon.fit();
      }
    };
    window.addEventListener('resize', handleResize);

    return () => {
      disposed = true;
      window.removeEventListener('resize', handleResize);
      sendWs({ type: 'unsubscribeSession', sessionId: session.id });
      if (termRef.current) {
        const { term, touchCleanup } = termRef.current as { term: { dispose: () => void }; touchCleanup?: () => void };
        touchCleanup?.();
        term.dispose();
        termRef.current = null;
      }
    };
  }, [session.id, sendWs]);

  // Listen for terminal output from WebSocket via typed event bus
  useEffect(() => {
    return onTerminalOutput((sessionId, data) => {
      if (sessionId === session.id && termRef.current) {
        const { term } = termRef.current as { term: { write: (data: string) => void } };
        term.write(data);
      }
    });
  }, [session.id]);

  // Voice recording
  async function toggleVoice() {
    if (isRecording) {
      cancelledRef.current = false;
      mediaRecorderRef.current?.stop();
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mediaRecorder = new MediaRecorder(stream, {
        mimeType: MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
          ? 'audio/webm;codecs=opus'
          : 'audio/webm',
      });
      mediaRecorderRef.current = mediaRecorder;
      chunksRef.current = [];
      cancelledRef.current = false;

      mediaRecorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunksRef.current.push(e.data);
      };

      mediaRecorder.onstop = async () => {
        stream.getTracks().forEach(t => t.stop());
        setIsRecording(false);

        if (cancelledRef.current) {
          cancelledRef.current = false;
          return;
        }

        const blob = new Blob(chunksRef.current, { type: 'audio/webm' });
        if (blob.size < 100) return;

        setIsTranscribing(true);
        try {
          const token = new URLSearchParams(window.location.search).get('token') || '';
          const form = new FormData();
          form.append('audio', blob);

          const res = await fetch(`/api/transcribe?token=${token}`, {
            method: 'POST',
            body: form,
          });

          if (res.ok) {
            const { text } = await res.json();
            if (text) {
              sendWs({ type: 'terminalInput', sessionId: session.id, data: text.trim() + '\n' });
            }
          }
        } catch (err) {
          console.error('Transcription failed:', err);
        } finally {
          setIsTranscribing(false);
        }
      };

      mediaRecorder.start(250);
      setIsRecording(true);
    } catch (err) {
      console.error('Mic access failed:', err);
      alert('Microphone access failed. Make sure you are using HTTPS or localhost.');
    }
  }

  function cancelRecording() {
    if (isRecording && mediaRecorderRef.current) {
      cancelledRef.current = true;
      mediaRecorderRef.current.stop();
    }
  }


  function sendEnter() {
    sendWs({ type: 'terminalInput', sessionId: session.id, data: '\r' });
  }

  function sendCommitPush() {
    const cmd = 'git add -A && git commit -m "update" && git push\n';
    sendWs({ type: 'terminalInput', sessionId: session.id, data: cmd });
  }

  // Auto-restart dead sessions when opened
  const hasAutoRestarted = useRef(false);
  useEffect(() => {
    if (session.status === 'dead' && !hasAutoRestarted.current) {
      hasAutoRestarted.current = true;
      onRestart();
    }
  }, [session.status, onRestart]);

  const statusText = session.status === 'dead' ? 'Stopped' : session.agentBusy ? 'Working' : 'Idle';

  return (
    <div className={styles.container}>
      {/* Header */}
      <div className={styles.header}>
        <button className={styles.backBtn} onClick={onBack} aria-label="Back">&larr;</button>
        <div className={styles.headerInfo}>
          <div className={styles.headerName}>{session.name}</div>
          <div className={`${styles.headerStatus} ${session.status === 'dead' ? styles.dead : session.agentBusy ? styles.active : styles.idle}`}>{statusText}</div>
        </div>
        <button className={styles.refreshBtn} onClick={() => window.location.reload()} aria-label="Refresh">&#x21bb;</button>
        <button className={styles.menuBtn} onClick={() => setShowMenu(true)} aria-label="Menu">&hellip;</button>
      </div>

      {/* Terminal */}
      <div className={styles.terminalContainer} ref={termContainerRef} />

      {/* Dead session overlay */}
      {session.status === 'dead' && (
        <div className={styles.deadOverlay}>
          <button className={styles.restartBtn} onClick={onRestart}>Restart Terminal</button>
        </div>
      )}

      {/* Floating action buttons */}
      <div className={styles.fabRow}>
        {isRecording && (
          <button
            className={styles.cancelFab}
            onClick={cancelRecording}
            aria-label="Cancel recording"
          >
            &times;
          </button>
        )}
        <button
          className={styles.commitFab}
          onClick={sendCommitPush}
          aria-label="Git commit and push"
        >
          push
        </button>
        <button
          className={styles.enterFab}
          onClick={sendEnter}
          aria-label="Send enter"
        >
          &#x23CE;
        </button>
        <button
          className={`${styles.micFab} ${isRecording ? styles.recording : ''} ${isTranscribing ? styles.transcribing : ''}`}
          onClick={toggleVoice}
          disabled={isTranscribing}
          aria-label={isTranscribing ? 'Transcribing' : isRecording ? 'Stop recording' : 'Voice input'}
        >
          {isTranscribing ? '\u2026' : isRecording ? '\u2713' : 'mic'}
        </button>
      </div>

      {/* Context menu */}
      {showMenu && (
        <>
          <div className={styles.overlay} onClick={() => setShowMenu(false)} />
          <div className={styles.menu}>
            <div className={styles.menuHandle} />
            <button onClick={() => {
              setShowMenu(false);
              const name = prompt('Agent name:', session.name);
              if (name) onRename(name);
            }}>&#x270F; Rename</button>
            <button onClick={() => { setShowMenu(false); onRestart(); }}>&#x21bb; Restart</button>
            <button onClick={() => { setShowMenu(false); onKill(); }}>&#x23F9; Stop</button>
            <button className={styles.danger} onClick={() => { setShowMenu(false); onRemove(); }}>
              &#x1F5D1; Delete
            </button>
          </div>
        </>
      )}
    </div>
  );
}
