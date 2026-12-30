export const STAGING_API_URL = 'https://franchisebridge-staging-api.onrender.com/api/v1';
export const PRODUCTION_API_URL = 'https://franchisebridge-api-u54k.onrender.com/api/v1';
export const MANUAL_LAN_IP = '172.22.82.210';
export type NetworkEnvironment = 'auto' | 'emulator' | 'lan' | 'production';

export function resolveTarget(
  target?: string, injected?: string, mode: NetworkEnvironment = 'auto',
  platform = 'android', dev = false
): string {
  if (target && target !== 'staging' && target !== 'production') {
    throw new Error('Invalid mobile build environment');
  }
  const live = target === 'production';
  const expected = live ? PRODUCTION_API_URL : STAGING_API_URL;
  if (injected && injected.replace(/\/+$/, '') !== expected) {
    throw new Error('Mobile API URL does not match the build environment');
  }
  if (mode === 'production' && !live) throw new Error('Production API blocked in test builds');
  if (mode === 'emulator' || mode === 'lan') {
    if (!dev || live) throw new Error('Local API only available during development');
    const host = mode === 'lan' ? MANUAL_LAN_IP : platform === 'android' ? '10.0.2.2' : 'localhost';
    return `http://${host}:5000/api/v1`;
  }
  return expected;
}

export function assertCheckoutTarget(api: string, key?: string): void {
  const prefix = api === PRODUCTION_API_URL ? 'rzp_live_' : 'rzp_test_';
  if (!key?.startsWith(prefix) || key.length <= prefix.length || key === 'rzp_test_placeholder_key') {
    throw new Error('Checkout blocked. Payment mode does not match this app build.');
  }
}
