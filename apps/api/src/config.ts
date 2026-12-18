/** Clearance threshold (zirconia) used when a case has no thresholdMm of its own. */
export const DEFAULT_THRESHOLD_MM = 1.0;

function required(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(
      `${name} is not set. Export it or copy .env.example to .env at the repo root.`,
    );
  }
  return value;
}

/**
 * Typed environment access. Values are read on each access, not at import,
 * so an entry point can load the .env file after its imports are evaluated.
 */
export const config = {
  DEFAULT_THRESHOLD_MM,
  /** `mock` (default) or `live`, as the engine reads it. */
  get aiMode(): 'mock' | 'live' {
    return process.env.AI_MODE === 'live' ? 'live' : 'mock';
  },
  /** Where the web app is served; dentist links point here. */
  get publicWebUrl(): string {
    return (process.env.PUBLIC_WEB_URL || 'http://localhost:5173').replace(
      /\/+$/,
      '',
    );
  },
  get databaseUrl(): string {
    return required('DATABASE_URL');
  },
  get engineUrl(): string {
    return required('ENGINE_URL');
  },
  get s3(): {
    endpoint: string;
    publicEndpoint: string;
    bucket: string;
    accessKey: string;
    secretKey: string;
  } {
    return {
      endpoint: required('S3_ENDPOINT'),
      publicEndpoint: required('S3_PUBLIC_ENDPOINT'),
      bucket: required('S3_BUCKET'),
      accessKey: required('S3_ACCESS_KEY'),
      secretKey: required('S3_SECRET_KEY'),
    };
  },
};
