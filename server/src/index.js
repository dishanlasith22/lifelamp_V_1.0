import { getConfig } from './config.js';
import { logger } from './logger.js';
import { createApp } from './app.js';
import { startDueRemindersJob } from './jobs/dueReminders.js';
import { startPurgeOldChatsJob } from './jobs/purgeOldChats.js';
import { startPaymentJobs } from './jobs/paymentsJobs.js';
import { startMatchingJobs } from './jobs/matchingJobs.js';
import { startFeedAheadJob } from './jobs/feedAheadJob.js';
import { startPhotoJobs } from './services/photoService.js';
import { resumeJobs } from './services/admin/contentStudioService.js';
import { recoverStudioJobs } from './services/admin/studioWorker.js';
import { startPhotoStudioWorker } from './services/admin/photoWorker.js';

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
startPhotoJobs(); // feed card photos from Pexels / Unsplash (only when a key is set)
resumeJobs(); // content studio: continue a bulk generation job interrupted by a restart
recoverStudioJobs(); // content studio v2: continue title / translation jobs left running
startFeedAheadJob(); // write articles ahead of readers (the feed never calls AI, 0030)
startPhotoStudioWorker(); // Photo studio: AI photos with RunPod (only when RUNPOD_API_KEY is set)
app.listen(config.PORT, () => logger.info(`LifeLamp API listening on :${config.PORT} (${config.NODE_ENV})`));
