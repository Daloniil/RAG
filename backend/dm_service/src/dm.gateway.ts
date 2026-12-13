import {
  OnGatewayConnection,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from "@nestjs/websockets";
import jwt, { Algorithm } from "jsonwebtoken";
import { Server, Socket } from "socket.io";
import { DmMessageEntity } from "./entities/dm-message.entity";

const JWT_SECRET =
  process.env.JWT_SECRET_KEY ||
  "dev-super-secret-jwt-key-change-in-prod-9f8e7d6c5b4a";
const JWT_ALGORITHM = (process.env.JWT_ALGORITHM || "HS256") as Algorithm;

@WebSocketGateway({
  path: "/dm-socket.io",
  cors: { origin: "*" },
})
export class DmGateway implements OnGatewayConnection {
  @WebSocketServer()
  server!: Server;

  private extractToken(client: Socket): string {
    const authToken = client.handshake.auth?.token;
    if (typeof authToken === "string" && authToken.trim()) {
      return authToken.trim();
    }
    const header = client.handshake.headers?.authorization;
    if (typeof header === "string" && header.toLowerCase().startsWith("bearer ")) {
      return header.slice(7).trim();
    }
    return "";
  }

  handleConnection(client: Socket) {
    const token = this.extractToken(client);
    if (!token) {
      client.disconnect(true);
      return;
    }
    try {
      const payload = jwt.verify(token, JWT_SECRET, {
        algorithms: [JWT_ALGORITHM],
      }) as jwt.JwtPayload;
      const username = typeof payload.username === "string" ? payload.username.trim() : "";
      if (!username) {
        client.disconnect(true);
        return;
      }
      client.data.username = username;
      client.join(`user:${username}`);
    } catch {
      client.disconnect(true);
    }
  }

  @SubscribeMessage("dm:join")
  handleJoin(client: Socket) {
    const verifiedUsername =
      typeof client.data.username === "string" ? client.data.username : "";
    if (verifiedUsername) {
      client.join(`user:${verifiedUsername}`);
    }
  }

  @SubscribeMessage("dm:typing")
  handleTyping(client: Socket, payload: { to?: string; typing?: boolean }) {
    const verifiedUsername =
      typeof client.data.username === "string" ? client.data.username : "";
    if (verifiedUsername && payload?.to) {
      this.server?.to(`user:${payload.to}`).emit("dm:typing", {
        from: verifiedUsername,
        typing: Boolean(payload.typing),
      });
    }
  }

  private emitPair(sender: string, recipient: string, event: string, data: unknown) {
    this.server?.to(`user:${sender}`).to(`user:${recipient}`).emit(event, data);
  }

  emitMessage(msg: DmMessageEntity) {
    this.emitPair(msg.sender_username, msg.recipient_username, "dm:message", msg);
  }

  emitUpdated(msg: DmMessageEntity) {
    this.emitPair(msg.sender_username, msg.recipient_username, "dm:updated", msg);
  }

  emitDeleted(msg: { id: number; sender_username: string; recipient_username: string }) {
    this.emitPair(msg.sender_username, msg.recipient_username, "dm:deleted", { id: msg.id });
  }

  emitReaction(msg: DmMessageEntity) {
    this.emitPair(msg.sender_username, msg.recipient_username, "dm:reaction", {
      id: msg.id,
      reactions: msg.reactions,
    });
  }

  emitRead(readerUsername: string, peerUsername: string) {
    this.emitPair(readerUsername, peerUsername, "dm:read", {
      reader_username: readerUsername,
      peer_username: peerUsername,
    });
  }

  emitNotification(targetUsername: string, payload: Record<string, unknown>) {
    this.server?.to(`user:${targetUsername}`).emit("dm:notification", payload);
  }
}
