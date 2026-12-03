import { COIN_PACKS } from '../constants.js';

export function ShopTab({ user, paymentsEnabled = false, paymentPhone, setPaymentPhone, paymentStatus, onBuyCoins }) {
  if (!paymentsEnabled) {
    return (
      <section className="home-content">
        <p className="eyebrow">COSMETICS & COINS</p>
        <h1>Coin shop</h1>
        <section className="panel guest-prompt" aria-label="Coin purchases unavailable">
          <h2>Coin purchases unavailable</h2>
          <p className="muted">
            M-Pesa coin purchases are currently unavailable on this server. Unlock table themes and cosmetics through wins and XP.
          </p>
        </section>
      </section>
    );
  }

  if (user?.isGuest) {
    return (
      <section className="home-content">
        <p className="eyebrow">COSMETICS & COINS</p>
        <h1>Coin shop</h1>
        <section className="panel guest-prompt">
          <h2>Account required for purchases</h2>
          <p className="muted">
            Guest sessions unlock table skins and cosmetics through wins and XP. Sign in with a Firebase account to purchase coin packs via M-Pesa.
          </p>
        </section>
      </section>
    );
  }

  return (
    <section className="home-content">
      <p className="eyebrow">SUPPORT THE GAME</p>
      <h1>Coin shop</h1>
      <p className="muted">Payments are verified by the server before coins are credited.</p>
      <div className="mode-grid coin-grid">
        {COIN_PACKS.map(pack => (
          <div className="panel coin-pack" key={pack.id}>
            <span>🪙</span>
            <strong>{pack.coins} coins</strong>
            <small>{pack.price} KES</small>
            <button className="secondary" onClick={() => onBuyCoins(pack.id)}>Pay with M-Pesa</button>
          </div>
        ))}
      </div>
      <label className="phone-field">
        M-Pesa number
        <input
          inputMode="numeric"
          placeholder="2547XXXXXXXX"
          value={paymentPhone}
          onChange={event => setPaymentPhone(event.target.value)}
        />
      </label>
      {paymentStatus && <p className="muted" role="status">{paymentStatus}</p>}
    </section>
  );
}
