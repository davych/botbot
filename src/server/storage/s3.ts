import { createHash } from "node:crypto";
import { S3Client, GetObjectCommand, HeadObjectCommand, PutObjectCommand, DeleteObjectCommand } from "@aws-sdk/client-s3";

export type StorageLocation = {
  endpoint: string; bucket: string; region: string; forcePathStyle: boolean; timeoutMs: number; prefix: string;
};
export type Credentials = { accessKeyId: string; secretAccessKey: string };
export const sha256 = (body: Uint8Array) => createHash("sha256").update(body).digest("hex");

export class StorageDriver {
  private client: S3Client;
  constructor(public location: StorageLocation, credentials: Credentials) {
    this.client = new S3Client({
      endpoint: location.endpoint,
      region: location.region,
      forcePathStyle: location.forcePathStyle,
      requestChecksumCalculation: "WHEN_REQUIRED",
      responseChecksumValidation: "WHEN_REQUIRED",
      maxAttempts: 2,
      credentials,
    });
  }

  close() { this.client.destroy(); }

  private options(signal?: AbortSignal) {
    const limit = AbortSignal.timeout(this.location.timeoutMs);
    return { abortSignal: signal ? AbortSignal.any([signal, limit]) : limit };
  }

  async put(key: string, data: Uint8Array, type: string, signal?: AbortSignal) {
    try {
      await this.client.send(new PutObjectCommand({
        Bucket: this.location.bucket, Key: key, Body: data, ContentType: type, IfNoneMatch: "*",
      }), this.options(signal));
    } catch (error) {
      if (!(error instanceof Error) || error.name !== "PreconditionFailed") throw error;
      const existing = await this.get(key, data.byteLength, signal);
      if (sha256(existing) !== sha256(data)) throw new Error("Object key conflict");
    }
  }

  async get(key: string, maxBytes: number, signal?: AbortSignal) {
    const data = await this.client.send(new GetObjectCommand({ Bucket: this.location.bucket, Key: key }), this.options(signal));
    if (!data.Body) throw new Error("Object is empty");
    if (data.ContentLength === undefined || data.ContentLength > maxBytes) {
      await data.Body.transformToWebStream().cancel();
      throw new Error("Object exceeds allowed size");
    }
    const bytes = await data.Body.transformToByteArray();
    if (bytes.length > maxBytes) throw new Error("Object exceeds allowed size");
    return bytes;
  }

  async head(key: string, signal?: AbortSignal) {
    return this.client.send(new HeadObjectCommand({ Bucket: this.location.bucket, Key: key }), this.options(signal));
  }

  async delete(key: string, signal?: AbortSignal) {
    return this.client.send(new DeleteObjectCommand({ Bucket: this.location.bucket, Key: key }), this.options(signal));
  }
}
