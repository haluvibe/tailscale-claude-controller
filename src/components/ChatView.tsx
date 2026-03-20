'use client';

import { useEffect, useRef, useState } from 'react';
import type { SessionData, ClaudeMessage } from '@/lib/types';
import styles from './ChatView.module.css';

interface Props {
  session: SessionData;
  onBack: () => void;
  onSend: (text: string) => void;
  onApprove: (approved: boolean) => void;
  onKill: () => void;
  onRemove: () => void;
  onRename: (name: string) => void;
}

// Safely extract displayable text from any message shape
function extractText(msg: ClaudeMessage): string {
  // result field (string)
  if (typeof msg.result === 'string') return msg.result;

  // content can be string or array of blocks
  if (typeof msg.content === 'string') return msg.content;
  if (Array.isArray(msg.content)) {
    return msg.content
      .filter(b => b.type === 'text')
      .map(b => b.text || '')
      .join('\n');
  }

  // message can be string or full API response object
  if (typeof msg.message === 'string') return msg.message;
  if (msg.message && typeof msg.message === 'object') {
    const apiMsg = msg.message as {
      content?: Array<{ type: string; text?: string }>;
      role?: string;
    };
    if (Array.isArray(apiMsg.content)) {
      const texts = apiMsg.content.filter(b => b.type === 'text').map(b => b.text || '').join('\n');
      if (texts) return texts;
      // tool_result user messages
      const content = apiMsg.content as Array<{ type: string; content?: string }>;
      return content
        .filter(b => b.type === 'tool_result')
        .map(b => b.content || '')
        .join('\n');
    }
  }

  return '';
}

// Extract tool use info from assistant messages
function extractToolUses(msg: ClaudeMessage): Array<{ name: string; input: Record<string, unknown> }> {
  const apiMsg = msg.message as { content?: Array<{ type: string; name?: string; input?: Record<string, unknown> }> } | undefined;
  if (!apiMsg || !Array.isArray(apiMsg.content)) return [];
  return apiMsg.content
    .filter(b => b.type === 'tool_use')
    .map(b => ({ name: b.name || 'unknown', input: b.input || {} }));
}

// Shorten a file path to last 3 segments
function shortenPath(p: unknown): string {
  if (typeof p !== 'string' || !p) return '';
  const parts = p.split('/');
  return parts.length <= 3 ? p : '.../' + parts.slice(-3).join('/');
}

// Turn a tool call into a human-readable one-liner
function toolSummary(name: string, input: Record<string, unknown>): string {
  switch (name) {
    case 'Read':
      return `Reading ${shortenPath(input.file_path)}`;
    case 'Edit':
      return `Editing ${shortenPath(input.file_path)}`;
    case 'Write':
      return `Writing ${shortenPath(input.file_path)}`;
    case 'Bash': {
      const desc = input.description as string | undefined;
      if (desc) return desc;
      const cmd = String(input.command || '');
      return `$ ${cmd.length > 60 ? cmd.substring(0, 60) + '...' : cmd}`;
    }
    case 'Glob':
      return `Finding files: ${input.pattern}`;
    case 'Grep':
      return `Searching for "${input.pattern}"`;
    case 'Agent':
      return `${input.description || 'Running sub-agent'}`;
    case 'WebFetch':
      return `Fetching ${shortenPath(input.url)}`;
    case 'WebSearch':
      return `Searching: ${input.query}`;
    case 'TodoWrite':
      return 'Updating tasks';
    case 'Skill':
      return `Running /${input.skill}`;
    case 'NotebookEdit':
      return `Editing notebook ${shortenPath(input.notebook_path)}`;
    default:
      return name;
  }
}

// Check if this is a tool-result user message (permission denial etc)
function isToolResultMessage(msg: ClaudeMessage): boolean {
  if (msg.type !== 'user') return false;
  if (typeof msg.message !== 'object' || msg.message === null) return false;
  const m = msg.message as { role?: string; content?: Array<{ type: string }> };
  return m.role === 'user' && Array.isArray(m.content) && m.content.some(b => b.type === 'tool_result');
}

// Check if any tool result in this message is an error
function hasToolError(msg: ClaudeMessage): boolean {
  const m = msg.message as { content?: Array<{ type: string; is_error?: boolean }> };
  if (!Array.isArray(m?.content)) return false;
  return m.content.some(b => b.type === 'tool_result' && b.is_error);
}

function getToolResultText(msg: ClaudeMessage): string {
  const m = msg.message as { content?: Array<{ type: string; content?: string; is_error?: boolean }> };
  if (!Array.isArray(m?.content)) return '';
  return m.content
    .filter(b => b.type === 'tool_result')
    .map(b => b.content || '')
    .join('\n');
}

export function ChatView({ session, onBack, onSend, onApprove, onKill, onRemove, onRename }: Props) {
  const [input, setInput] = useState('');
  const [showMenu, setShowMenu] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const messagesRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);

  // Auto-scroll on new messages
  useEffect(() => {
    const el = messagesRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [session.messages]);

  function handleSend() {
    const text = input.trim();
    if (!text) return;
    onSend(text);
    setInput('');
    if (inputRef.current) inputRef.current.style.height = 'auto';
  }

  function handleKeyDown(e: React.KeyboardEvent) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  }

  function autoGrow(el: HTMLTextAreaElement) {
    el.style.height = 'auto';
    el.style.height = Math.min(el.scrollHeight, 120) + 'px';
  }

  // Voice input via OpenAI Whisper — records audio, uploads for transcription
  async function toggleVoice() {
    if (isRecording) {
      // Stop recording — mediaRecorder.onstop will handle transcription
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

      mediaRecorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunksRef.current.push(e.data);
      };

      mediaRecorder.onstop = async () => {
        // Stop all tracks to release mic
        stream.getTracks().forEach(t => t.stop());
        setIsRecording(false);

        const blob = new Blob(chunksRef.current, { type: 'audio/webm' });
        if (blob.size < 100) return; // too short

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
              setInput(prev => prev ? prev + ' ' + text : text);
              inputRef.current?.focus();
            }
          }
        } catch (err) {
          console.error('Transcription failed:', err);
        } finally {
          setIsTranscribing(false);
        }
      };

      mediaRecorder.start(250); // collect chunks every 250ms
      setIsRecording(true);
    } catch (err) {
      console.error('Mic access failed:', err);
      alert('Microphone access denied');
    }
  }

  const statusText = session.status === 'running' ? 'Working...'
    : session.status === 'waiting_approval' ? 'Waiting for approval'
    : session.status === 'idle' ? 'Online'
    : session.status === 'error' ? 'Error'
    : 'Offline';

  return (
    <div className={styles.container}>
      {/* Header */}
      <div className={styles.header}>
        <button className={styles.backBtn} onClick={onBack}>&larr;</button>
        <div className={styles.headerInfo}>
          <div className={styles.headerName}>{session.name}</div>
          <div className={`${styles.headerStatus} ${styles[session.status] || ''}`}>{statusText}</div>
        </div>
        <button className={styles.refreshBtn} onClick={() => window.location.reload()} title="Refresh">&#x21bb;</button>
        <button className={styles.menuBtn} onClick={() => setShowMenu(true)}>&hellip;</button>
      </div>

      {/* Terminal output */}
      <div className={styles.terminal} ref={messagesRef}>
        {session.messages.length === 0 && (
          <div className={styles.termEmpty}>Send a message to start this agent</div>
        )}
        {session.messages.map((msg, i) => (
          <TerminalLine key={i} msg={msg} />
        ))}
        {session.status === 'running' && (
          <div className={styles.thinking}>
            <span className={styles.dot} /><span className={styles.dot} /><span className={styles.dot} />
          </div>
        )}
      </div>

      {/* Approval bar */}
      {session.status === 'waiting_approval' && (
        <div className={styles.approvalBar}>
          <span className={styles.approvalLabel}>Approve tool use?</span>
          <button className={styles.denyBtn} onClick={() => onApprove(false)}>Deny</button>
          <button className={styles.approveBtn} onClick={() => onApprove(true)}>Allow</button>
        </div>
      )}

      {/* Input */}
      <div className={styles.inputArea}>
        <button
          className={`${styles.micBtn} ${isRecording ? styles.recording : ''} ${isTranscribing ? styles.transcribing : ''}`}
          onClick={toggleVoice}
          disabled={isTranscribing}
        >
          {isTranscribing ? '...' : '🎤'}
        </button>
        <textarea
          ref={inputRef}
          className={styles.input}
          rows={1}
          placeholder="Message..."
          value={input}
          onChange={(e) => { setInput(e.target.value); autoGrow(e.target); }}
          onKeyDown={handleKeyDown}
        />
        <button
          className={styles.sendBtn}
          onClick={handleSend}
          disabled={!input.trim()}
        >
          &uarr;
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
            <button onClick={() => { setShowMenu(false); onKill(); }}>&#x23F9; Stop Agent</button>
            <button className={styles.danger} onClick={() => { setShowMenu(false); onRemove(); }}>
              &#x1F5D1; Delete
            </button>
          </div>
        </>
      )}
    </div>
  );
}

function TerminalLine({ msg }: { msg: ClaudeMessage }) {
  const type = msg.type;

  // === USER MESSAGES ===
  if (type === 'user') {
    // Tool result messages — only show errors, hide successful results
    if (isToolResultMessage(msg)) {
      if (!hasToolError(msg)) return null;
      const text = getToolResultText(msg);
      if (!text) return null;
      return <div className={`${styles.line} ${styles.errorLine}`}>{text}</div>;
    }
    // Normal user message
    const text = typeof msg.message === 'string' ? msg.message : '';
    if (!text) return null;
    return (
      <div className={styles.line}>
        <span className={styles.prompt}>&gt; </span>
        <span className={styles.userText}>{text}</span>
      </div>
    );
  }

  // === ASSISTANT MESSAGES ===
  if (type === 'assistant') {
    const toolUses = extractToolUses(msg);
    const text = extractText(msg);

    // Has tool uses — show compact one-liners
    if (toolUses.length > 0) {
      return (
        <>
          {toolUses.map((tool, i) => (
            <div key={i} className={`${styles.line} ${styles.toolActivity}`}>
              {toolSummary(tool.name, tool.input)}
            </div>
          ))}
          {text && (
            <div className={styles.line}>
              <span className={styles.assistantText}>{text}</span>
            </div>
          )}
        </>
      );
    }

    // Text-only assistant message
    if (text) {
      return (
        <div className={styles.line}>
          <span className={styles.assistantText}>{text}</span>
        </div>
      );
    }

    return null;
  }

  // === SKIP NOISE ===
  // result duplicates assistant, system/init is internal, rate_limit_event is noise
  if (type === 'result' || type === 'rate_limit_event') return null;
  if (type === 'system') return null;
  if (type === 'raw') return null;

  // === ERRORS ===
  if (type === 'error') {
    const text = typeof msg.message === 'string' ? msg.message : '';
    return <div className={`${styles.line} ${styles.errorLine}`}>{text}</div>;
  }

  // === CATCH-ALL: don't render unknown types (prevents React object-as-child crash) ===
  return null;
}
