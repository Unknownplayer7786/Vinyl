import { useRef, useState } from 'react';
import { Users, Copy, LogOut, Radio } from 'lucide-react';
import { useUI } from '../state/ui';
import { useEscape } from '../lib/useEscape';
import { useFocusTrap } from '../lib/useFocusTrap';
import {
  useListenRoom,
  startListenRoom,
  leaveListenRoom,
  sendRoomReaction,
  generateRoomCode,
} from '../lib/listenTogether';
import { copyTextWithToast } from '../lib/clipboard';

const REACTIONS = ['🔥', '💜', '🎧', '✨'];

export default function ListenTogetherModal() {
  const ui = useUI();
  const room = useListenRoom();
  const [nickname, setNickname] = useState(room.nickname || 'Listener');
  const [joinCode, setJoinCode] = useState('');

  const close = () => ui.setListenRoomOpen(false);
  useEscape(ui.listenRoomOpen, close);
  const trapRef = useRef<HTMLDivElement>(null);
  useFocusTrap(trapRef, ui.listenRoomOpen);

  if (!ui.listenRoomOpen) return null;

  const copyShareLink = () => {
    const base = window.location.href.split('#')[0];
    const url = `${base}#/?room=${encodeURIComponent(room.code)}`;
    // Honest outcome: a denied clipboard must not be reported as copied.
    void copyTextWithToast(url, `Room link copied (${room.code})`);
  };

  return (
    <div className="modal-scrim" onClick={close}>
      <div ref={trapRef} tabIndex={-1} className="modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Listen Together">
        <h3><Users size={19} style={{ verticalAlign: -3, marginRight: 8, color: 'var(--accent)' }} />Listen Together</h3>

        {room.active ? (
          <div>
            <div
              style={{
                padding: '16px 18px',
                borderRadius: 16,
                background: 'var(--accent-soft)',
                border: '1px solid var(--glass-border-accent)',
                marginBottom: 16,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 12,
                flexWrap: 'wrap',
              }}
            >
              <div>
                <div style={{ fontSize: 11, textTransform: 'uppercase', letterSpacing: 1.2, color: 'var(--muted)', fontWeight: 700 }}>
                  {room.role === 'host' ? 'Hosting room' : 'Synced to room'} · {room.peers} peer{room.peers === 1 ? '' : 's'}
                </div>
                <div style={{ fontSize: 26, fontWeight: 900, letterSpacing: 3, color: 'var(--accent)', marginTop: 2 }}>
                  {room.code}
                </div>
              </div>
              <button type="button" className="btn secondary small" onClick={copyShareLink}>
                <Copy size={14} /> Copy invite
              </button>
            </div>

            <div className="setting-desc" style={{ marginBottom: 14 }}>
              Send a live reaction to everyone in the room:
            </div>
            {room.lastReaction && (
              <div style={{ marginBottom: 12 }}>
                <span className="badge accent" style={{ textTransform: 'none', letterSpacing: 0, fontSize: 12.5 }}>
                  {room.lastReaction.emoji} {room.lastReaction.from}
                </span>
              </div>
            )}
            <div style={{ display: 'flex', gap: 8, marginBottom: 18 }}>
              {REACTIONS.map((em) => (
                <button
                  key={em}
                  type="button"
                  className="chip"
                  style={{ flex: 1, fontSize: 18, justifyContent: 'center', display: 'inline-flex', alignItems: 'center' }}
                  onClick={() => sendRoomReaction(em)}
                >
                  {em}
                </button>
              ))}
            </div>

            <div className="modal-actions">
              <button type="button" className="btn danger" onClick={() => leaveListenRoom()}>
                <LogOut size={15} /> Leave room
              </button>
              <button type="button" className="btn secondary" onClick={close}>Done</button>
            </div>
          </div>
        ) : (
          <div>
            <div className="setting-desc" style={{ marginBottom: 14 }}>
              Listen in real-time sync with friends across tabs or devices — no account or server setup required.
            </div>
            <div className="form-field">
              <label>Your display name</label>
              <input aria-label="Your display name"
                className="input"
                value={nickname}
                onChange={(e) => setNickname(e.target.value)}
                placeholder="Alex"
                maxLength={24}
              />
            </div>

            <div style={{ display: 'flex', gap: 10, marginBottom: 18 }}>
              <button
                type="button"
                className="btn"
                style={{ width: '100%', justifyContent: 'center' }}
                onClick={() => startListenRoom({ code: generateRoomCode(), role: 'host', nickname })}
              >
                <Radio size={16} /> Start new live room
              </button>
            </div>

            <div className="form-field" style={{ marginBottom: 8 }}>
              <label>Or join a friend's room code</label>
              <div style={{ display: 'flex', gap: 8 }}>
                <input
                  className="input"
                  value={joinCode}
                  onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
                  placeholder="6-CHAR CODE"
                  maxLength={8}
                  style={{ letterSpacing: 2, fontWeight: 700, textTransform: 'uppercase' }}
                />
                <button
                  type="button"
                  className="btn secondary"
                  disabled={joinCode.trim().length < 4}
                  onClick={() => startListenRoom({ code: joinCode, role: 'guest', nickname })}
                >
                  Join
                </button>
              </div>
            </div>

            <div className="modal-actions">
              <button type="button" className="btn ghost" onClick={close}>Close</button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
