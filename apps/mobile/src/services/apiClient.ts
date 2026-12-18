import axios, { AxiosInstance, AxiosRequestConfig, AxiosResponse, InternalAxiosRequestConfig } from 'axios';
import { ENV, resolveApiBaseUrl, NetworkEnvironment } from '../config/env';
import { SecureStorageService } from './secureStorage';
import { ApiResponse, ApiError } from '../types/api';

class ApiClient {
  private instance: AxiosInstance;
  private isRefreshing = false;
  private failedQueue: Array<{
    resolve: (token: string) => void;
    reject: (error: any) => void;
  }> = [];

  private static isWarmingUp = false;
  private static hasWarmedUp = false;

  constructor() {
    this.instance = axios.create({
      baseURL: ENV.API_BASE_URL,
      timeout: ENV.TIMEOUT_MS,
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
    });

    console.log(`[ApiClient] Initialized with Base URL: ${ENV.API_BASE_URL} (timeout: ${ENV.TIMEOUT_MS}ms)`);
    this.setupInterceptors();
  }

  /**
   * Non-blocking background health check to pre-warm the backend (e.g. Render spin-up).
   * Runs once per app session, never blocks UI, never throws to caller.
   */
  public static warmUpBackend(): void {
    if (ApiClient.hasWarmedUp || ApiClient.isWarmingUp) {
      return;
    }
    ApiClient.isWarmingUp = true;
    const healthUrl = ENV.HEALTH_URL;
    console.log(`[ApiClient] Initiating background pre-warm ping to: ${healthUrl}`);

    axios
      .get(healthUrl, { timeout: 45000 })
      .then((res) => {
        ApiClient.hasWarmedUp = true;
        console.log(`[ApiClient] Backend pre-warm successful: status=${res.status} (${res.data?.status || 'healthy'})`);
      })
      .catch((err) => {
        console.log(`[ApiClient] Backend pre-warm notice: ${err.message || 'ping in progress'}`);
      })
      .finally(() => {
        ApiClient.isWarmingUp = false;
      });
  }

  /**
   * Switch API backend URL at runtime (e.g. between Emulator, LAN, Production)
   */
  public setEnvironment(mode: NetworkEnvironment): string {
    const newBaseUrl = resolveApiBaseUrl(mode);
    this.instance.defaults.baseURL = newBaseUrl;
    console.log(`[ApiClient] Base URL updated to: ${newBaseUrl}`);
    return newBaseUrl;
  }

  public getBaseUrl(): string {
    return this.instance.defaults.baseURL || ENV.API_BASE_URL;
  }

  private processQueue(error: any, token: string | null = null): void {
    this.failedQueue.forEach((promise) => {
      if (token) {
        promise.resolve(token);
      } else {
        promise.reject(error);
      }
    });
    this.failedQueue = [];
  }

  private setupInterceptors(): void {
    // 1. Request Interceptor: Attach Bearer JWT and track request start timestamp
    this.instance.interceptors.request.use(
      async (config: InternalAxiosRequestConfig) => {
        (config as any)._requestStartTime = Date.now();
        const token = await SecureStorageService.getAccessToken();
        if (token && config.headers) {
          config.headers.Authorization = `Bearer ${token}`;
        }
        return config;
      },
      (error) => Promise.reject(error)
    );

    // 2. Response Interceptor: Handle Token Refresh on 401 & granular error diagnostics
    this.instance.interceptors.response.use(
      (response: AxiosResponse) => {
        const startTime = (response.config as any)?._requestStartTime;
        const durationMs = startTime ? Date.now() - startTime : 0;
        const method = response.config?.method?.toUpperCase() || 'GET';
        const url = `${response.config?.baseURL || ''}${response.config?.url || ''}`;
        console.log(`[ApiClient] Response [${method} ${url}] status=${response.status} (${durationMs}ms)`);
        return response.data;
      },
      async (error) => {
        const originalRequest = error.config as InternalAxiosRequestConfig & { _retry?: boolean };
        const startTime = (originalRequest as any)?._requestStartTime;
        const durationMs = startTime ? Date.now() - startTime : 0;
        const method = originalRequest?.method?.toUpperCase() || 'REQUEST';
        const targetUrl = `${originalRequest?.baseURL || ''}${originalRequest?.url || ''}`;

        // Case A: No HTTP response received (Timeout, DNS, or Network drop)
        if (!error.response) {
          let category = 'NETWORK_ERROR';
          let userMessage = 'Unable to connect to FranchiseBridge server. Please check your network.';

          if (error.code === 'ECONNABORTED' || error.message?.toLowerCase().includes('timeout')) {
            category = 'TIMEOUT';
            userMessage = 'Connection timed out. The server may be waking up from standby, please try again in a moment.';
          } else if (error.code === 'ENOTFOUND' || error.code === 'ERR_NAME_NOT_RESOLVED') {
            category = 'DNS_ERROR';
            userMessage = 'Unable to resolve server address. Please verify your internet connection.';
          } else if (error.code === 'ECONNREFUSED' || error.code === 'ERR_NETWORK') {
            category = 'NETWORK_DISCONNECT';
            userMessage = 'Network connection failed. Please verify your Wi-Fi or mobile data.';
          }

          console.warn(`[ApiClient] Request Failed: [${method} ${targetUrl}] category=${category} code=${error.code || 'NO_CODE'} (${durationMs}ms)`);

          const networkError: ApiError = {
            message: userMessage,
            statusCode: 0,
            category,
            code: error.code,
            durationMs,
            targetUrl,
          };
          return Promise.reject(networkError);
        }

        const isAuthRoute =
          originalRequest.url?.includes('/auth/login') ||
          originalRequest.url?.includes('/auth/register') ||
          originalRequest.url?.includes('/auth/refresh');

        // Case B: Handle 401 on protected routes (attempt token refresh)
        if (error.response.status === 401 && !originalRequest._retry && !isAuthRoute) {
          if (this.isRefreshing) {
            return new Promise((resolve, reject) => {
              this.failedQueue.push({ resolve, reject });
            })
              .then((newToken) => {
                originalRequest.headers.Authorization = `Bearer ${newToken}`;
                return this.instance(originalRequest);
              })
              .catch((err) => Promise.reject(err));
          }

          originalRequest._retry = true;
          this.isRefreshing = true;

          try {
            const refreshToken = await SecureStorageService.getRefreshToken();
            if (!refreshToken) {
              throw new Error('No refresh token available');
            }

            // Call existing backend refresh endpoint: POST /api/v1/auth/refresh
            const refreshResponse = await axios.post<{ success: boolean; data: { token: string } }>(
              `${this.getBaseUrl()}/auth/refresh`,
              { refreshToken }
            );

            const newToken = refreshResponse.data?.data?.token;
            if (!newToken) {
              throw new Error('Refresh response missing token');
            }

            // Update stored token
            const oldUser = await SecureStorageService.getUser();
            if (oldUser) {
              await SecureStorageService.saveTokens({ token: newToken, refreshToken });
            }

            this.processQueue(null, newToken);

            originalRequest.headers.Authorization = `Bearer ${newToken}`;
            return this.instance(originalRequest);
          } catch (refreshErr) {
            this.processQueue(refreshErr, null);
            await SecureStorageService.clearAuthData();

            const parsedError: ApiError = {
              message: 'Session expired. Please log in again.',
              statusCode: 401,
              category: 'SESSION_EXPIRED',
              code: '401',
              durationMs,
              targetUrl,
            };
            return Promise.reject(parsedError);
          } finally {
            this.isRefreshing = false;
          }
        }

        // Case C: Server responded with HTTP error status (4xx, 5xx)
        let category = 'HTTP_ERROR';
        let backendMessage = error.response.data?.message;

        if (error.response.status === 401) {
          category = 'AUTHENTICATION_ERROR';
          backendMessage = backendMessage || 'Invalid email or password. Please try again.';
        } else if (error.response.status === 403) {
          category = 'FORBIDDEN';
          backendMessage = backendMessage || 'Access denied or account is suspended.';
        } else if (error.response.status === 429) {
          category = 'RATE_LIMITED';
          backendMessage = backendMessage || 'Too many attempts. Please try again after a few minutes.';
        } else if (error.response.status >= 500) {
          category = 'SERVER_ERROR';
          backendMessage = backendMessage || 'FranchiseBridge server encountered an error. Please try again later.';
        } else {
          backendMessage = backendMessage || error.message || 'An unexpected error occurred.';
        }

        console.warn(`[ApiClient] HTTP Error: [${method} ${targetUrl}] status=${error.response.status} category=${category} (${durationMs}ms)`);

        const parsedError: ApiError = {
          message: backendMessage,
          statusCode: error.response.status,
          errors: error.response.data?.errors,
          category,
          code: String(error.response.status),
          durationMs,
          targetUrl,
        };

        return Promise.reject(parsedError);
      }
    );
  }

  // Generic HTTP helpers
  public async get<T>(url: string, config?: AxiosRequestConfig): Promise<ApiResponse<T>> {
    return (this.instance.get(url, config) as unknown) as Promise<ApiResponse<T>>;
  }

  public async post<T>(url: string, data?: any, config?: AxiosRequestConfig): Promise<ApiResponse<T>> {
    return (this.instance.post(url, data, config) as unknown) as Promise<ApiResponse<T>>;
  }

  public async put<T>(url: string, data?: any, config?: AxiosRequestConfig): Promise<ApiResponse<T>> {
    return (this.instance.put(url, data, config) as unknown) as Promise<ApiResponse<T>>;
  }

  public async patch<T>(url: string, data?: any, config?: AxiosRequestConfig): Promise<ApiResponse<T>> {
    return (this.instance.patch(url, data, config) as unknown) as Promise<ApiResponse<T>>;
  }

  public async delete<T>(url: string, config?: AxiosRequestConfig): Promise<ApiResponse<T>> {
    return (this.instance.delete(url, config) as unknown) as Promise<ApiResponse<T>>;
  }

  public warmUpBackend(): void {
    ApiClient.warmUpBackend();
  }
}

export { ApiClient };
export const apiClient = new ApiClient();
