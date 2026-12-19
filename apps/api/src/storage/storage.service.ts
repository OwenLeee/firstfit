import {
  CopyObjectCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { Injectable } from '@nestjs/common';
import { config } from '../config.js';

function s3Client(endpoint: string, accessKey: string, secretKey: string) {
  return new S3Client({
    endpoint,
    region: 'us-east-1',
    forcePathStyle: true,
    credentials: { accessKeyId: accessKey, secretAccessKey: secretKey },
  });
}

/** Object storage (MinIO in development) shared with the engine. */
@Injectable()
export class StorageService {
  private readonly bucket: string;
  private readonly internal: S3Client;
  // A presigned signature covers the host, so browser URLs must be signed
  // against the endpoint the browser will actually call.
  private readonly public: S3Client;

  constructor() {
    const s3 = config.s3;
    this.bucket = s3.bucket;
    this.internal = s3Client(s3.endpoint, s3.accessKey, s3.secretKey);
    this.public = s3Client(s3.publicEndpoint, s3.accessKey, s3.secretKey);
  }

  async putObject(
    key: string,
    body: Uint8Array,
    contentType: string,
  ): Promise<void> {
    await this.internal.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: body,
        ContentType: contentType,
      }),
    );
  }

  async getObject(key: string): Promise<Uint8Array> {
    const res = await this.internal.send(
      new GetObjectCommand({ Bucket: this.bucket, Key: key }),
    );
    if (!res.Body) throw new Error(`Object ${key} has no body`);
    return res.Body.transformToByteArray();
  }

  /** Copies within the bucket; the same destination key is simply overwritten. */
  async copyObject(fromKey: string, toKey: string): Promise<void> {
    await this.internal.send(
      new CopyObjectCommand({
        Bucket: this.bucket,
        Key: toKey,
        CopySource: `${this.bucket}/${encodeURI(fromKey)}`,
      }),
    );
  }

  /** Removes one object; a missing key is not an error. */
  async deleteObject(key: string): Promise<void> {
    await this.internal.send(
      new DeleteObjectCommand({ Bucket: this.bucket, Key: key }),
    );
  }

  presignGet(key: string, ttlSec = 900): Promise<string> {
    return getSignedUrl(
      this.public,
      new GetObjectCommand({ Bucket: this.bucket, Key: key }),
      { expiresIn: ttlSec },
    );
  }
}
