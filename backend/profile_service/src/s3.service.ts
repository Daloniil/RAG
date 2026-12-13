import {
  CreateBucketCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { Injectable, OnModuleInit } from "@nestjs/common";
import { randomUUID } from "crypto";

@Injectable()
export class S3Service implements OnModuleInit {
  private client!: S3Client;
  private bucket = process.env.S3_BUCKET || "avatars";
  private mediaBucket = process.env.S3_MEDIA_BUCKET || "chat-media";

  async onModuleInit() {
    this.client = new S3Client({
      endpoint: process.env.S3_ENDPOINT || process.env.S3_ENDPOINT_URL || "http://s3:9000",
      region: process.env.S3_REGION || "us-east-1",
      credentials: {
        accessKeyId: process.env.S3_ACCESS_KEY || "minioadmin",
        secretAccessKey: process.env.S3_SECRET_KEY || "minioadmin",
      },
      forcePathStyle: true,
    });

    void Promise.all([
      this.ensureBucket(this.bucket),
      this.ensureBucket(this.mediaBucket),
    ]);
  }

  private async ensureBucket(bucketName: string) {
    for (let attempt = 0; attempt < 15; attempt++) {
      try {
        try {
          await this.client.send(new HeadBucketCommand({ Bucket: bucketName }));
        } catch {
          await this.client.send(new CreateBucketCommand({ Bucket: bucketName }));
        }
        return;
      } catch {
        await new Promise((r) => setTimeout(r, 1500));
      }
    }
  }

  async uploadAvatar(userId: number, buffer: Buffer, contentType: string): Promise<string> {
    const ext = contentType.includes("png") ? "png" : contentType.includes("webp") ? "webp" : "jpg";
    const key = `user-${userId}-${randomUUID().slice(0, 8)}.${ext}`;
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: buffer,
        ContentType: contentType,
      })
    );
    return `/avatars/${key}`;
  }

  async findMediaByHash(sha256: string): Promise<{ url: string; contentType: string } | null> {
    const candidates: [string, string][] = [
      [`sha256-${sha256}.jpg`, "image/jpeg"],
      [`sha256-${sha256}.png`, "image/png"],
      [`sha256-${sha256}.webp`, "image/webp"],
    ];
    for (const [key, contentType] of candidates) {
      try {
        await this.client.send(new HeadObjectCommand({ Bucket: this.mediaBucket, Key: key }));
        return { url: `/media/${key}`, contentType };
      } catch {
        // not found
      }
    }
    return null;
  }

  async uploadMediaHashed(
    sha256: string,
    buffer: Buffer,
    contentType: string
  ): Promise<{ url: string; cached: boolean; sha256: string; contentType: string }> {
    const existing = await this.findMediaByHash(sha256);
    if (existing) {
      return { url: existing.url, cached: true, sha256, contentType: existing.contentType };
    }
    const ext = contentType.includes("png") ? "png" : contentType.includes("webp") ? "webp" : "jpg";
    const key = `sha256-${sha256}.${ext}`;
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.mediaBucket,
        Key: key,
        Body: buffer,
        ContentType: contentType,
      })
    );
    return { url: `/media/${key}`, cached: false, sha256, contentType };
  }
}
