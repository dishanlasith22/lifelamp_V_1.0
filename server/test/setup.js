import { setAccountStatusDeps } from '../src/services/accountStatusService.js';

// Route tests do not have a database: every account is active unless a test says otherwise.
setAccountStatusDeps({ lookup: async () => ({ status: 'active', deleted: false }), touch: async () => {} });
