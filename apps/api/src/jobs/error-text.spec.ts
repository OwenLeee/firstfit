import { NoSuchKey, S3ServiceException } from '@aws-sdk/client-s3';
import { EngineError } from '../qc/engine-error.js';
import { errorCode } from './error-text.js';

const MARKER = 'secret-marker-7f3a';

describe('errorCode', () => {
  it('names the class but never repeats the message', () => {
    expect(errorCode(new Error(`read ${MARKER}`))).toBe('Error');
    expect(errorCode(new SyntaxError(`Unexpected token in ${MARKER}`))).toBe(
      'SyntaxError',
    );
    expect(errorCode(MARKER)).toBe('string');
  });

  it('adds the S3 error name and status', () => {
    const err = new NoSuchKey({
      message: MARKER,
      $metadata: { httpStatusCode: 404 },
    });
    expect(errorCode(err)).toBe('NoSuchKey HTTP 404');
    const denied = new S3ServiceException({
      name: 'AccessDenied',
      $fault: 'client',
      message: MARKER,
      $metadata: { httpStatusCode: 403 },
    });
    expect(errorCode(denied)).toBe('AccessDenied HTTP 403');
  });

  it('adds a stable code such as a Prisma error code', () => {
    const err = Object.assign(new Error(MARKER), {
      name: 'PrismaClientKnownRequestError',
      code: 'P2025',
    });
    expect(errorCode(err)).toBe('PrismaClientKnownRequestError P2025');
    const odd = Object.assign(new Error(MARKER), { code: `x ${MARKER}` });
    expect(errorCode(odd)).toBe('Error');
  });

  it('keeps an engine error message, which is already reduced to its status', () => {
    expect(
      errorCode(new EngineError('engine /v1/clearance failed: HTTP 422', 422)),
    ).toBe('engine /v1/clearance failed: HTTP 422');
  });
});
