import { Toast } from './Toast.jsx';

export function LobbyScreen({ roomCode, notice, onCopy, onBack }) {
  return (
    <main className="page narrow">
      <button className="back" onClick={onBack}>← Back</button>
      <section className="panel lobby-panel">
        <div className="brand-mark">🌐</div>
        <h2>Waiting for a challenger</h2>
        <p className="muted">Share this room code with your friend</p>
        <div className="room-code">{roomCode}</div>
        <button className="secondary" onClick={onCopy}>Copy code</button>
        <p className="muted small">Keep this screen open until your friend joins.</p>
      </section>
      {notice && <Toast message={notice} />}
    </main>
  );
}
