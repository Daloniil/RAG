import { BadRequestException, Body, Controller, Get, Headers, Param, Patch, Post } from "@nestjs/common";
import { createHash } from "crypto";
import { ProfileService } from "./profile.service";
import { S3Service } from "./s3.service";
import { parseUserIdHeader } from "./shared/utils/headers";

@Controller()
export class ProfileController {
  constructor(
    private readonly profileService: ProfileService,
    private readonly s3Service: S3Service
  ) {}

  @Get("profile")
  getProfile(@Headers("x-user-id") userIdHeader?: string) {
    return this.profileService.getProfile(parseUserIdHeader(userIdHeader));
  }

  @Get("profile/by-username/:username")
  getProfileByUsername(@Param("username") username: string) {
    return this.profileService.getProfileByUsername(username);
  }

  @Post("internal/profiles/init")
  initProfile(@Body() body: { id: number; username: string; email: string }) {
    return this.profileService.initProfile(body);
  }

  @Patch("profile")
  updateProfile(
    @Headers("x-user-id") userIdHeader: string | undefined,
    @Body()
    body: {
      username?: string;
      avatar_url?: string | null;
      position?: string | null;
      department?: string | null;
      bio?: string | null;
    }
  ) {
    return this.profileService.updateProfile(parseUserIdHeader(userIdHeader), body || {});
  }

  @Post("profile/avatar")
  uploadAvatar(
    @Headers("x-user-id") userIdHeader: string | undefined,
    @Body() body: { data_url: string }
  ) {
    return this.profileService.uploadAvatarDataUrl(parseUserIdHeader(userIdHeader), body?.data_url || "");
  }

  @Post("media/check")
  async checkMediaHashes(@Body() body: { hashes: string[] }) {
    const hashes = Array.isArray(body?.hashes) ? body.hashes.slice(0, 10) : [];
    const results: Record<string, { url: string; contentType: string } | null> = {};
    for (const h of hashes) {
      if (typeof h === "string" && /^[a-f0-9]{64}$/.test(h)) {
        results[h] = await this.s3Service.findMediaByHash(h);
      }
    }
    return { results };
  }

  @Post("media/upload")
  async uploadMedia(@Body() body: { data_url: string }) {
    const match = /^data:(image\/(?:png|jpeg|jpg|webp));base64,([A-Za-z0-9+/=]+)$/.exec(
      (body?.data_url || "").trim()
    );
    if (!match) {
      throw new BadRequestException("Only PNG, JPEG, and WEBP images are supported");
    }
    const contentType = match[1] === "image/jpg" ? "image/jpeg" : match[1];
    const buffer = Buffer.from(match[2], "base64");
    if (buffer.length > 5 * 1024 * 1024) {
      throw new BadRequestException("Image must be under 5MB");
    }
    const sha256 = createHash("sha256").update(buffer).digest("hex");
    return this.s3Service.uploadMediaHashed(sha256, buffer, contentType);
  }
}
