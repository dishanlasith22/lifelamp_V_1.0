import { getConfig } from './config.js';
import { logger } from './logger.js';
import { createApp } from './app.js';
import { startDueRemindersJob } from './jobs/dueReminders.js';
import { startPurgeOldChatsJob } from './jobs/purgeOldChats.js';
import { startPaymentJobs } from './jobs/paymentsJobs.js';
import { startMatchingJobs } from './jobs/matchingJobs.js';

let config;
try {
  config = getConfig();
} catch (err) {
  console.error(err.message);
  process.exit(1);
}

const app = await createApp();
startDueRemindersJob();
startPurgeOldChatsJob();
startPaymentJobs();
startMatchingJobs();
app.listen(config.PORT, () => logger.info(`LifeLamp API listening on :${config.PORT} (${config.NODE_ENV})`));
