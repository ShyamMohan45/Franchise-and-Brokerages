import Constants from 'expo-constants';
import { Platform } from 'react-native';

export type NetworkEnvironment = 'auto' | 'emulator' | 'lan' | 'production';

// Default port for FranchiseBridge Express API
const BACKEND_PORT = 5000;
const API_PREFIX = '/api/v1';

// Optional Workstation IP for explicit local LAN device testing when requested
export const MANUAL_LAN_IP = '172.22.82.210';

// Production Cloud Backend API URL (Secure HTTPS Public Internet Endpoint)
export const PRODUCTION_API_URL = 'https://franchisebridge-api-u54k.onrender.com/api/v1';

/**
 * Resolves the appropriate backend API address.
 * 
 * Precedence:
 * 1. Explicit development mode ('emulator', 'lan', 'production')
 * 2. Injected environment variable (EXPO_PUBLIC_API_URL)
 * 3. Embedded configuration in app.json (Constants.expoConfig.extra.apiUrl)
 * 4. Default: Production HTTPS cloud API URL (works on all networks, mobile data, & Wi-Fi)
 */
export function resolveApiBaseUrl(mode: NetworkEnvironment = 'auto'): string {
  // 1. Explicit development overrides
  if (mode === 'production') {
    return PRODUCTION_API_URL;
  }

  if (mode === 'emulator') {
    return Platform.OS === 'android'
      ? `http://10.0.2.2:${BACKEND_PORT}${API_PREFIX}`
      : `http://localhost:${BACKEND_PORT}${API_PREFIX}`;
  }

  if (mode === 'lan') {
    return `http://${MANUAL_LAN_IP}:${BACKEND_PORT}${API_PREFIX}`;
  }

  // 2. Highest precedence in auto mode: Injected environment variable (EAS Build / .env / Metro)
  if (process.env.EXPO_PUBLIC_API_URL) {
    return process.env.EXPO_PUBLIC_API_URL;
  }

  // 3. Embedded app.json extra configuration (standalone preview / release APK fallback)
  const extraApiUrl = (Constants.expoConfig?.extra as Record<string, any> | undefined)?.apiUrl;
  if (extraApiUrl) {
    return extraApiUrl;
  }

  // 4. Secure Production Fallback:
  // Default to production cloud API so the mobile app always works over public internet,
  // cellular data, and any Wi-Fi network without relying on local workstation connectivity.
  return PRODUCTION_API_URL;
}

export const ENV = {
  APP_NAME: 'FranchiseBridge',
  APP_VERSION: '1.0.0',
  DEFAULT_ENV: 'auto' as NetworkEnvironment,
  TIMEOUT_MS: 60000,
  API_BASE_URL: resolveApiBaseUrl('auto'),
  HEALTH_URL: `${resolveApiBaseUrl('auto')}/health`,
};
