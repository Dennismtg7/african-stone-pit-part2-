import { COIN_PACKS } from '../constants.js';

export function ShopTab({ paymentPhone, setPaymentPhone, paymentStatus, onBuyCoins }) {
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
