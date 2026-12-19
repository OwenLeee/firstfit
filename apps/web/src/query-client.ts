import { QueryClient } from '@tanstack/react-query'
import { HttpError } from './api'

/** Tries a failed load again, up to three times, unless the API refused the request itself. */
export function retryUnlessClientError(failureCount: number, error: Error): boolean {
  // A 4xx (an unknown id, an expired link) gives the same answer every time.
  if (error instanceof HttpError && error.status >= 400 && error.status < 500) {
    return false
  }
  return failureCount < 3
}

export function createQueryClient() {
  return new QueryClient({
    defaultOptions: { queries: { retry: retryUnlessClientError } },
  })
}
