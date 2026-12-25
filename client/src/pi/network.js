// One build serves both sites (0038): test.lifelamp.pro is the Pi Testnet site, every other host uses
// VITE_PI_NETWORK. The network picks which Pi app, account and block explorer are used.
export const networkForHost = (host, fallback = import.meta.env.VITE_PI_NETWORK) =>
  /^test\./i.test(host ?? '') || fallback !== 'mainnet' ? 'testnet' : 'mainnet';

export const PI_NETWORK = networkForHost(typeof window === 'undefined' ? '' : window.location.hostname);
