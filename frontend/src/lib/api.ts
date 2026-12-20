const cleanEnvUrl = (raw?: string): string =>
  (raw || "").replace(/[\r\n]/g, "").trim().replace(/\/+$/, "");

const PRODUCTION_API_HOSTS = new Set([
  "https://franchisebridge-api-u54k.onrender.com",
  "https://franchisebridge-api-u54n.onrender.com",
]);

function isStagingOrPreviewDeployment(): boolean {
  return (
    process.env.NEXT_PUBLIC_APP_ENV === "staging" ||
    process.env.VERCEL_ENV === "preview" ||
    process.env.NEXT_PUBLIC_VERCEL_ENV === "preview" ||
    process.env.NEXT_PUBLIC_STAGING_GUARD_ENV === "preview" ||
    process.env.VERCEL_GIT_COMMIT_REF === "staging" ||
    process.env.NEXT_PUBLIC_VERCEL_GIT_COMMIT_REF === "staging" ||
    process.env.NEXT_PUBLIC_STAGING_GUARD_REF === "staging"
  );
}

function resolveApiHostSafely(): { host: string; configError: string | null } {
  if (isStagingOrPreviewDeployment()) {
    const stagingCandidate = cleanEnvUrl(
      process.env.NEXT_PUBLIC_STAGING_API_HOST || process.env.NEXT_PUBLIC_API_HOST
    );
    if (!stagingCandidate || PRODUCTION_API_HOSTS.has(stagingCandidate)) {
      return {
        host: "",
        configError:
          "Staging Safeguard: Staging/Preview frontend is missing an isolated staging backend URL (NEXT_PUBLIC_STAGING_API_HOST / NEXT_PUBLIC_API_HOST) and cannot connect to the production backend.",
      };
    }
    return { host: stagingCandidate, configError: null };
  }

  const host =
    cleanEnvUrl(process.env.NEXT_PUBLIC_API_HOST) ||
    (process.env.NODE_ENV === "production"
      ? "https://franchisebridge-api-u54k.onrender.com"
      : "http://localhost:5000");

  return { host, configError: null };
}

const resolvedHostState = resolveApiHostSafely();

export const STAGING_API_CONFIG_ERROR: string | null = resolvedHostState.configError;

export const API_HOST_URL = resolvedHostState.host;

export const API_BASE_URL =
  typeof window !== "undefined"
    ? "/api"
    : STAGING_API_CONFIG_ERROR
    ? ""
    : (() => {
        if (isStagingOrPreviewDeployment()) {
          const explicitApiUrl = cleanEnvUrl(
            process.env.NEXT_PUBLIC_STAGING_API_URL || process.env.NEXT_PUBLIC_API_URL
          );
          if (explicitApiUrl && Array.from(PRODUCTION_API_HOSTS).some((p) => explicitApiUrl.startsWith(p))) {
            return `${API_HOST_URL}/api`;
          }
          return explicitApiUrl || `${API_HOST_URL}/api`;
        }
        return cleanEnvUrl(process.env.NEXT_PUBLIC_API_URL) || `${API_HOST_URL}/api`;
      })();

export const API_V1_URL =
  typeof window !== "undefined"
    ? "/api/v1"
    : STAGING_API_CONFIG_ERROR
    ? ""
    : `${API_HOST_URL}/api/v1`;

/**
 * Resolves document, SOP, and uploaded asset URLs safely.
 * If the path is already a full absolute URL (e.g., S3 presigned URL https://...), it returns it as is.
 * If it's a relative storage path (e.g., /uploads/...), it prepends the backend host.
 */
export function resolveAssetUrl(path?: string | null): string {
  if (!path) return "";
  if (
    path.startsWith("http://") ||
    path.startsWith("https://") ||
    path.startsWith("blob:") ||
    path.startsWith("data:")
  ) {
    return path;
  }
  const cleanPath = path.startsWith("/") ? path : `/${path}`;
  return `${API_HOST_URL}${cleanPath}`;
}

export interface ApiResponse<T = any> {
  success: boolean;
  message?: string;
  data?: T;
  errors?: any;
  meta?: {
    page?: number;
    limit?: number;
    total?: number;
    totalPages?: number;
    [key: string]: any;
  };
}

class ApiClient {
  private baseUrl: string;

  constructor(baseUrl: string) {
    this.baseUrl = baseUrl;
  }

  public getBaseUrl(): string {
    return this.baseUrl;
  }

  private getToken(): string | null {
    if (typeof window !== "undefined") {
      return localStorage.getItem("fb_auth_token");
    }
    return null;
  }

  private setToken(token: string) {
    if (typeof window !== "undefined") {
      localStorage.setItem("fb_auth_token", token);
    }
  }

  private removeToken() {
    if (typeof window !== "undefined") {
      localStorage.removeItem("fb_auth_token");
    }
  }

  private async request<T>(endpoint: string, options: RequestInit = {}): Promise<ApiResponse<T>> {
    if (STAGING_API_CONFIG_ERROR) {
      throw new Error(STAGING_API_CONFIG_ERROR);
    }
    const url = `${this.baseUrl}${endpoint}`;
    const token = this.getToken();

    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      ...(options.headers as Record<string, string>),
    };

    if (token) {
      headers["Authorization"] = `Bearer ${token}`;
    }

    const config: RequestInit = {
      ...options,
      headers,
      credentials: "include", // Include cookies for session
    };

    const isNetworkError = (err: any) =>
      err?.name === "TypeError" ||
      /failed to fetch|network|load failed/i.test(String(err?.message || ""));
    const isWakeStatus = (status: number) =>
      status === 502 || status === 503 || status === 504;

    const method = (options.method || "GET").toUpperCase();
    const isIdempotentMethod =
      method === "GET" || method === "HEAD" || method === "OPTIONS";

    const executeFetch = async (): Promise<Response> => {
      // Never automatically retry non-idempotent requests (POST/PUT/PATCH/DELETE)
      if (!isIdempotentMethod) {
        return await fetch(url, config);
      }

      const retryDelays = [2000, 4000, 6000];
      let lastErr: any;

      for (let attempt = 0; attempt <= retryDelays.length; attempt++) {
        try {
          const res = await fetch(url, config);
          if (!isWakeStatus(res.status) || attempt === retryDelays.length) {
            return res;
          }
        } catch (err: any) {
          lastErr = err;
          if (!isNetworkError(err) || attempt === retryDelays.length) {
            throw err;
          }
        }

        // Warm backend health endpoint in parallel while waiting for Render container wake-up
        fetch("/api/v1/health", { method: "GET", cache: "no-store" }).catch(() => {});
        await new Promise((r) => setTimeout(r, retryDelays[attempt]));
      }

      throw lastErr || new Error("Network request failed");
    };

    try {
      let response: Response;
      try {
        response = await executeFetch();
      } catch (fetchErr: any) {
        if (isNetworkError(fetchErr)) {
          throw new Error(
            "Unable to reach the FranchiseBridge server. The backend may be waking up or temporarily unavailable—please wait 30 seconds and try again."
          );
        }
        throw fetchErr;
      }

      const rawText = await response.text();
      let data: ApiResponse<T>;
      try {
        data = rawText ? (JSON.parse(rawText) as ApiResponse<T>) : { success: response.ok };
      } catch {
        data = {
          success: false,
          message:
            response.status >= 500
              ? `Backend service is temporarily unavailable (HTTP ${response.status}). Please try again shortly.`
              : `Unexpected response from server (HTTP ${response.status}).`,
        };
      }

      if (!response.ok) {
        if (response.status === 401 && typeof window !== "undefined") {
          // Token expired or invalid
          this.removeToken();
        }
        throw new Error(data.message || `Request failed with status ${response.status}`);
      }

      return data;
    } catch (error: any) {
      throw error;
    }
  }

  // HTTP Method wrappers
  async get<T>(endpoint: string, queryParams?: Record<string, any>): Promise<ApiResponse<T>> {
    let url = endpoint;
    if (queryParams) {
      const params = new URLSearchParams();
      Object.entries(queryParams).forEach(([key, value]) => {
        if (value !== undefined && value !== null && value !== "") {
          params.append(key, String(value));
        }
      });
      const queryString = params.toString();
      if (queryString) {
        url += (url.includes("?") ? "&" : "?") + queryString;
      }
    }
    return this.request<T>(url, { method: "GET" });
  }

  async post<T>(endpoint: string, body?: any): Promise<ApiResponse<T>> {
    return this.request<T>(endpoint, {
      method: "POST",
      body: body ? JSON.stringify(body) : undefined,
    });
  }

  async put<T>(endpoint: string, body?: any): Promise<ApiResponse<T>> {
    return this.request<T>(endpoint, {
      method: "PUT",
      body: body ? JSON.stringify(body) : undefined,
    });
  }

  async patch<T>(endpoint: string, body?: any): Promise<ApiResponse<T>> {
    return this.request<T>(endpoint, {
      method: "PATCH",
      body: body ? JSON.stringify(body) : undefined,
    });
  }

  async delete<T>(endpoint: string): Promise<ApiResponse<T>> {
    return this.request<T>(endpoint, { method: "DELETE" });
  }

  async upload<T>(endpoint: string, formData: FormData): Promise<ApiResponse<T>> {
    const url = `${this.baseUrl}${endpoint}`;
    const token = this.getToken();

    const headers: Record<string, string> = {};
    if (token) {
      headers["Authorization"] = `Bearer ${token}`;
    }

    const config: RequestInit = {
      method: "POST",
      body: formData,
      headers,
      credentials: "include",
    };

    const response = await fetch(url, config);
    const data: ApiResponse<T> = await response.json();

    if (!response.ok) {
      throw new Error(data.message || `Upload failed with status ${response.status}`);
    }

    return data;
  }

  saveAuth(token: string) {
    this.setToken(token);
  }

  clearAuth() {
    this.removeToken();
  }
}

export const api = new ApiClient(API_BASE_URL);
