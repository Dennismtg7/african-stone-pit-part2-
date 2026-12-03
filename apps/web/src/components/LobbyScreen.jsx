import { Toast } from './Toast.jsx';

export function LobbyScreen({ roomCode, notice, onCopy, onBack }) {
  async function shareRoom() {
    const shareText = `🪨 Join my African Stone Pit match! Room code: ${roomCode}`;
    if (navigator.share) {
      try {
        await navigator.share({ title: 'African Stone Pit', text: shareText, url: window.location.href });
        return;
      } catch {
        // Fall back to clipboard
      }
    }
    onCopy();
  }

  return (
    <main className="page narrow">
      <button className="back" onClick={onBack}>← Back</button>
      <section className="panel lobby-panel">
        <div className="brand-mark">🌐</div>
        <h2>Waiting for a challenger</h2>
        <p className="muted">Share this room code with your friend</p>
        <div className="room-code">{roomCode}</div>
        <div className="modal-actions">
          <button type="button" className="secondary" onClick={onCopy}>Copy code</button>
          <button type="button" className="primary" onClick={shareRoom}>Share invite</button>
        </div>
        <p className="muted small">Keep this screen open until your friend joins.</p>
      </section>
      {notice && <Toast message={notice} />}
    </main>
  );
}
