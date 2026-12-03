export function LeaderboardTab({ players }) {
  return (
    <section className="home-content">
      <p className="eyebrow">THE BEST OF THE BEST</p>
      <h1>Leaderboard</h1>
      {players.length === 0 ? (
        <p className="muted">No ranked games completed yet. Finish an AI or Online match to appear here.</p>
      ) : (
        players.map((entry, index) => (
          <div className="rank-row" key={`${entry.name}-${index}`}>
            <b>#{index + 1}</b>
            <span>{entry.avatar} {entry.name}</span>
            <small>{entry.points} pts · {entry.wins} wins</small>
          </div>
        ))
      )}
    </section>
  );
}
