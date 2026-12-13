import {
  BadGatewayException,
  BadRequestException,
  Injectable,
  OnModuleInit,
  UnauthorizedException,
} from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import bcrypt from "bcryptjs";
import { randomUUID } from "crypto";
import jwt, { Algorithm, SignOptions } from "jsonwebtoken";
import { DataSource, Repository } from "typeorm";
import { AuthOutboxService } from "./auth.outbox";
import { AuthUserEntity } from "./entities/auth-user.entity";

const JWT_SECRET =
  process.env.JWT_SECRET_KEY ||
  "dev-super-secret-jwt-key-change-in-prod-9f8e7d6c5b4a";
const JWT_ALGORITHM = (process.env.JWT_ALGORITHM || "HS256") as Algorithm;
const JWT_EXPIRE_MINUTES = Number(process.env.JWT_EXPIRE_MINUTES || 1440);

export interface PublicUser {
  id: number;
  username: string;
  email: string;
  avatar_url: string | null;
  position: string | null;
  department: string | null;
  bio: string | null;
  created_at: Date;
}

@Injectable()
export class AuthService implements OnModuleInit {
  constructor(
    @InjectRepository(AuthUserEntity)
    private readonly userRepo: Repository<AuthUserEntity>,
    private readonly dataSource: DataSource,
    private readonly outbox: AuthOutboxService
  ) {}

  async onModuleInit() {
    await this.dataSource.query(`
      CREATE TABLE IF NOT EXISTS users (
        id SERIAL PRIMARY KEY,
        username VARCHAR(64) UNIQUE NOT NULL,
        email VARCHAR(255) UNIQUE NOT NULL,
        hashed_password VARCHAR(255) NOT NULL,
        avatar_url TEXT NULL,
        position VARCHAR(120) NULL,
        department VARCHAR(120) NULL,
        bio TEXT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);
    await this.dataSource.query(`
      CREATE TABLE IF NOT EXISTS saga_log (
        saga_id VARCHAR(64) PRIMARY KEY,
        saga_type VARCHAR(64) NOT NULL,
        entity_id INTEGER NULL,
        status VARCHAR(24) NOT NULL,
        error_message TEXT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);
  }

  private toPublicUser(user: AuthUserEntity): PublicUser {
    return {
      id: user.id,
      username: user.username,
      email: user.email,
      avatar_url: user.avatar_url ?? null,
      position: user.position ?? null,
      department: user.department ?? null,
      bio: user.bio ?? null,
      created_at: user.created_at,
    };
  }

  private signAccessToken(user: AuthUserEntity): string {
    const options: SignOptions = {
      algorithm: JWT_ALGORITHM,
      expiresIn: JWT_EXPIRE_MINUTES * 60,
    };
    return jwt.sign(
      {
        sub: String(user.id),
        username: user.username,
      },
      JWT_SECRET,
      options
    );
  }

  async register(input: { username: string; email: string; password: string }) {
    const username = (input.username || "").trim();
    const email = (input.email || "").trim().toLowerCase();
    const password = input.password || "";

    if (username.length < 2 || username.length > 64) {
      throw new BadRequestException("Username must be between 2 and 64 characters");
    }
    if (!email || !email.includes("@")) {
      throw new BadRequestException("Valid email is required");
    }
    if (password.length < 6) {
      throw new BadRequestException("Password must be at least 6 characters");
    }

    const existingEmail = await this.userRepo.findOne({ where: { email } });
    if (existingEmail) {
      throw new BadRequestException("Email is already registered");
    }

    const existingUsername = await this.userRepo.findOne({ where: { username } });
    if (existingUsername) {
      throw new BadRequestException("Username is already taken");
    }

    const hashedPassword = await bcrypt.hash(password, 10);
    const sagaId = randomUUID();

    // SAGA Step 1: Create auth user + log SAGA state in auth_db
    const saved = await this.dataSource.transaction(async (manager) => {
      const created = manager.create(AuthUserEntity, {
        username,
        email,
        hashed_password: hashedPassword,
        created_at: new Date(),
      });
      const txSaved = await manager.save(AuthUserEntity, created);
      await manager.query(
        `INSERT INTO saga_log (saga_id, saga_type, entity_id, status) VALUES ($1, 'user_registration', $2, 'started')`,
        [sagaId, txSaved.id]
      );
      return txSaved;
    });

    // SAGA Step 2: Initialize profile in profile_service (profile_db)
    const profileServiceUrl = (process.env.PROFILE_SERVICE_URL || "http://lb:3003").replace(/\/$/, "");
    try {
      const resp = await fetch(`${profileServiceUrl}/internal/profiles/init`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: saved.id, username: saved.username, email: saved.email }),
      });
      if (!resp.ok) {
        throw new Error(`profile_service returned ${resp.status}`);
      }
    } catch (err) {
      // SAGA Compensating Transaction: rollback user in auth_db
      await this.dataSource.transaction(async (manager) => {
        await manager.delete(AuthUserEntity, { id: saved.id });
        await manager.query(
          `UPDATE saga_log SET status = 'compensated', error_message = $2, updated_at = NOW() WHERE saga_id = $1`,
          [sagaId, err instanceof Error ? err.message : String(err)]
        );
      });
      throw new BadGatewayException("Registration failed during profile initialization (rolled back)");
    }

    // SAGA Step 3: Mark SAGA completed and enqueue user.created in Outbox
    await this.dataSource.transaction(async (manager) => {
      await manager.query(
        `UPDATE saga_log SET status = 'completed', updated_at = NOW() WHERE saga_id = $1`,
        [sagaId]
      );
      await this.outbox.enqueueOutbox(manager, "user.created", {
        id: saved.id,
        username: saved.username,
        email: saved.email,
      });
    });

    return {
      access_token: this.signAccessToken(saved),
      token_type: "bearer",
      user: this.toPublicUser(saved),
    };
  }

  async login(input: { email: string; password: string }) {
    const email = (input.email || "").trim().toLowerCase();
    const password = input.password || "";

    const user = await this.userRepo.findOne({ where: { email } });
    if (!user) {
      throw new UnauthorizedException("Invalid email or password");
    }

    const valid = await bcrypt.compare(password, user.hashed_password);
    if (!valid) {
      throw new UnauthorizedException("Invalid email or password");
    }

    return {
      access_token: this.signAccessToken(user),
      token_type: "bearer",
      user: this.toPublicUser(user),
    };
  }

  async meByUserId(userId: number): Promise<PublicUser> {
    const user = await this.userRepo.findOne({ where: { id: userId } });
    if (!user) {
      throw new UnauthorizedException("Invalid or expired access token");
    }
    return this.toPublicUser(user);
  }

  async verifyAccessToken(token: string): Promise<PublicUser> {
    if (!token) {
      throw new UnauthorizedException("Invalid or expired access token");
    }
    try {
      const payload = jwt.verify(token, JWT_SECRET, {
        algorithms: [JWT_ALGORITHM],
      }) as jwt.JwtPayload;
      const userId = Number(payload.sub);
      if (!Number.isInteger(userId) || userId <= 0) {
        throw new UnauthorizedException("Invalid or expired access token");
      }
      return await this.meByUserId(userId);
    } catch {
      throw new UnauthorizedException("Invalid or expired access token");
    }
  }
}
