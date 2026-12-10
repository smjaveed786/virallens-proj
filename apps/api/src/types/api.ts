export interface ApiSuccessResponse<T> {
  success: true;
  data: T;
}

export interface ApiErrorResponse {
  success: false;
  error: {
    code: string;
    message: string;
    details?: unknown;
  };
}

export interface HealthStatus {
  status: "ok";
  service: string;
  environment: string;
  version: string;
  uptimeSeconds: number;
  timestamp: string;
}
