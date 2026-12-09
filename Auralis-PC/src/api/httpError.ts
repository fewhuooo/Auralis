import { ApiProblemError, isProblemDetails, type ApiProblemDetails } from '../services/localCore.ts';

export { ApiProblemError };

interface FailedResponse {
  response?: {
    status?: unknown;
    data?: unknown;
  };
  /** Axios sets request when the transport was attempted but no response arrived. */
  request?: unknown;
  message?: unknown;
}

export function toApiProblem(error: unknown): ApiProblemDetails {
  const failed = (error && typeof error === 'object' ? error : {}) as FailedResponse;
  const status = typeof failed.response?.status === 'number' && Number.isInteger(failed.response.status)
    ? failed.response.status
    : failed.request
      ? 0
      : 500;

  if (isProblemDetails(failed.response?.data)) return failed.response.data;

  return {
    title: 'Request failed',
    status,
    detail: typeof failed.message === 'string' ? failed.message : undefined,
  };
}

export function createApiProblemError(error: unknown): ApiProblemError {
  return new ApiProblemError(toApiProblem(error));
}
