import './config.js';
import { createApp } from './app.js';

const { server, io, store } = createApp();
const port = Number(process.env.PORT || 3001);

server.listen(port, () => {
  console.log(`Stone Pit API listening on port ${port} (${store.mode} store)`);
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    io.close();
    server.close(() => process.exit(0));
  });
}
