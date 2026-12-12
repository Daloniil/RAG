import { BadRequestException, Injectable, NotFoundException } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { Repository } from "typeorm";
import { UserEntity } from "./entities/user.entity";
import { S3Service } from "./s3.service";

@Injectable()
export class ProfileService {
  constructor(
    @InjectRepository(UserEntity)
    private readonly userRepo: Repository<UserEntity>,
    private readonly s3: S3Service
  ) {}

  async getProfile(userId: number) {
    const user = await this.userRepo.findOne({ where: { id: userId } });
    if (!user) {
      throw new NotFoundException("User not found");
    }
    return user;
  }

  async getProfileByUsername(username: string) {
    const user = await this.userRepo.findOne({ where: { username: username.trim() } });
    if (!user) {
      throw new NotFoundException("User not found");
    }
    return user;
  }

  async updateProfile(
    userId: number,
    input: {
      username?: string;
      avatar_url?: string | null;
      position?: string | null;
      department?: string | null;
      bio?: string | null;
    }
  ) {
    const user = await this.getProfile(userId);

    if (input.username !== undefined) {
      const nextUsername = input.username.trim();
      if (!/^[a-zA-Z0-9_-]{2,64}$/.test(nextUsername)) {
        throw new BadRequestException("Invalid username format");
      }
      if (nextUsername !== user.username) {
        const taken = await this.userRepo.exist({ where: { username: nextUsername } });
        if (taken) {
          throw new BadRequestException("Username is already taken");
        }
        user.username = nextUsername;
      }
    }

    if (input.avatar_url !== undefined) {
      user.avatar_url = input.avatar_url ? input.avatar_url.trim() : null;
    }
    if (input.position !== undefined) {
      user.position = input.position ? input.position.trim().slice(0, 120) : null;
    }
    if (input.department !== undefined) {
      user.department = input.department ? input.department.trim().slice(0, 120) : null;
    }
    if (input.bio !== undefined) {
      user.bio = input.bio ? input.bio.trim().slice(0, 1000) : null;
    }

    return this.userRepo.save(user);
  }

  async uploadAvatarDataUrl(userId: number, dataUrl: string) {
    const match = /^data:(image\/(?:png|jpeg|jpg|webp));base64,([A-Za-z0-9+/=]+)$/.exec(
      (dataUrl || "").trim()
    );
    if (!match) {
      throw new BadRequestException("Invalid image data URL (expected png/jpeg/webp base64)");
    }
    const contentType = match[1] === "image/jpg" ? "image/jpeg" : match[1];
    const buffer = Buffer.from(match[2], "base64");
    if (buffer.length > 2 * 1024 * 1024) {
      throw new BadRequestException("Avatar image must be under 2MB");
    }

    const avatarUrl = await this.s3.uploadAvatar(userId, buffer, contentType);
    return this.updateProfile(userId, { avatar_url: avatarUrl });
  }
}
