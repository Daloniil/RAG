import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Post,
  UnauthorizedException,
} from "@nestjs/common";
import { AuthService } from "./auth.service";

@Controller("auth")
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Post("register")
  @HttpCode(HttpStatus.CREATED)
  async register(
    @Body() body: { username: string; email: string; password: string }
  ) {
    return this.authService.register(body);
  }

  @Post("login")
  @HttpCode(HttpStatus.OK)
  async login(@Body() body: { email: string; password: string }) {
    return this.authService.login(body);
  }

  @Get("me")
  async me(
    @Headers("authorization") authorization?: string,
    @Headers("x-user-id") xUserId?: string
  ) {
    if (authorization && authorization.toLowerCase().startsWith("bearer ")) {
      const token = authorization.slice(7).trim();
      return this.authService.verifyAccessToken(token);
    }
    if (xUserId) {
      const uid = Number(xUserId);
      if (Number.isInteger(uid) && uid > 0) {
        return this.authService.meByUserId(uid);
      }
    }
    throw new UnauthorizedException("Invalid or expired access token");
  }
}
