import { BadRequestException } from "@nestjs/common";

export function parseUserIdHeader(headerVal?: string): number {
  const num = Number(headerVal);
  if (!headerVal || !Number.isInteger(num) || num <= 0) {
    throw new BadRequestException("Missing or invalid X-User-Id header");
  }
  return num;
}
