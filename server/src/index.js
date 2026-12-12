import { getConfig } from './config.js';
import { logger } from './logger.js';
import { createApp } from './app.js';

let config;
try {
  config = getConfig();
} catch (err) {
  console.error(err.message);
  process.exit(1);
}

const app = await createApp();
app.listen(config.PORT, () => logger.info(`LifeLamp API listening on :${config.PORT} (${config.NODE_ENV})`));
