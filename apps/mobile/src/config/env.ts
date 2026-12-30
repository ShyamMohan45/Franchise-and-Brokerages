import { Platform } from 'react-native';
import { resolveTarget, type NetworkEnvironment } from './target';
export { PRODUCTION_API_URL, STAGING_API_URL, MANUAL_LAN_IP, type NetworkEnvironment } from './target';

export function resolveApiBaseUrl(mode: NetworkEnvironment = 'auto'): string {
  return resolveTarget(process.env.EXPO_PUBLIC_APP_ENV, process.env.EXPO_PUBLIC_API_URL, mode, Platform.OS, __DEV__);
}

export const ENV = {
  APP_NAME: 'Dealbranzo',
  APP_VERSION: '1.0.0',
  DEFAULT_ENV: 'auto' as NetworkEnvironment,
  TIMEOUT_MS: 60000,
  API_BASE_URL: resolveApiBaseUrl('auto'),
  HEALTH_URL: `${resolveApiBaseUrl('auto')}/health`,
};
