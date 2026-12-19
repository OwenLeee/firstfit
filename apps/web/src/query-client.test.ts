import { describe, expect, it } from 'vitest'
import { HttpError } from './api'
import { createQueryClient, retryUnlessClientError } from './query-client'

describe('retrying a failed request', () => {
  it('does not retry an answer about the request itself', () => {
    expect(retryUnlessClientError(0, new HttpError('Loading the case', 404))).toBe(false)
    expect(retryUnlessClientError(0, new HttpError('Loading the case', 410))).toBe(false)
  })

  it('retries a server error or a dropped connection a few times', () => {
    expect(retryUnlessClientError(0, new HttpError('Loading the case', 500))).toBe(true)
    expect(retryUnlessClientError(2, new TypeError('Failed to fetch'))).toBe(true)
    expect(retryUnlessClientError(3, new TypeError('Failed to fetch'))).toBe(false)
  })

  it('is how the app retries every query', () => {
    const retry = createQueryClient().getDefaultOptions().queries?.retry
    expect(retry).toBe(retryUnlessClientError)
  })
})
