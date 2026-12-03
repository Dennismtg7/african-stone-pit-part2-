import { useEffect, useState } from 'react';
import { AVATARS } from '../constants.js';

export function ProfileTab({ user, onSave }) {
  const [name, setName] = useState(user.name);
  const [avatar, setAvatar] = useState(user.avatar);

  useEffect(() => {
    setName(user.name);
    setAvatar(user.avatar);
  }, [user.name, user.avatar]);

  return (
    <section className="panel profile-panel">
      <p className="eyebrow">YOUR ACCOUNT</p>
      <h1>Player profile</h1>
      <form onSubmit={event => { event.preventDefault(); onSave({ name, avatar }); }}>
        <label>
          Display name
          <input maxLength="18" required value={name} onChange={event => setName(event.target.value)} />
        </label>
        <p className="form-label">Choose avatar</p>
        <div className="avatar-select">
          {AVATARS.slice(0, 8).map(option => (
            <button
              type="button"
              aria-label={`Avatar ${option}`}
              className={avatar === option ? 'selected' : ''}
              key={option}
              onClick={() => setAvatar(option)}
            >
              {option}
            </button>
          ))}
        </div>
        <button className="primary">Save profile</button>
      </form>
    </section>
  );
}
