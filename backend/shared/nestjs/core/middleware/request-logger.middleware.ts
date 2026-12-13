import { Injectable, Logger, NestMiddleware } from "@nestjs/common";

interface ReqLike {
  method: string;
  originalUrl?: string;
  url: string;
}

interface ResLike {
  statusCode: number;
  on(event: "finish", listener: () => void): void;
}

@Injectable()
export class RequestLoggerMiddleware implements NestMiddleware {
  private readonly logger = new Logger("HTTP");

  use(req: ReqLike, res: ResLike, next: () => void): void {
    const started = Date.now();
    const path = req.originalUrl || req.url;

    res.on("finish", () => {
      const ms = Date.now() - started;
      if (res.statusCode >= 500) {
        this.logger.error(`${req.method} ${path} ${res.statusCode} (${ms}ms)`);
      } else if (res.statusCode >= 400) {
        this.logger.warn(`${req.method} ${path} ${res.statusCode} (${ms}ms)`);
      } else if (path !== "/health" && ms > 50) {
        this.logger.log(`${req.method} ${path} ${res.statusCode} (${ms}ms)`);
      }
    });

    next();
  }
}
