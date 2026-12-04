import { CreateBucketCommand, HeadBucketCommand, S3Client } from "@aws-sdk/client-s3";

const { MINIO_ENDPOINT, MINIO_BUCKET, MINIO_REGION, MINIO_ROOT_USER, MINIO_ROOT_PASSWORD } = process.env;
if (!MINIO_ENDPOINT || !MINIO_BUCKET || !MINIO_ROOT_USER || !MINIO_ROOT_PASSWORD) {
  throw new Error("Set local MinIO settings first");
}
const client = new S3Client({
  endpoint: MINIO_ENDPOINT, region: MINIO_REGION ?? "us-east-1", forcePathStyle: true,
  credentials: { accessKeyId: MINIO_ROOT_USER, secretAccessKey: MINIO_ROOT_PASSWORD },
});
try {
  try {
    await client.send(new HeadBucketCommand({ Bucket: MINIO_BUCKET }));
  } catch (error) {
    if (!(error instanceof Error) || !"404,NotFound,NoSuchBucket".split(",").includes(error.name)) throw error;
    await client.send(new CreateBucketCommand({ Bucket: MINIO_BUCKET }));
  }
  console.info("Local private bucket ready");
} finally {
  client.destroy();
}
