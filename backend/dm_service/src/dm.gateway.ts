import {
  OnGatewayConnection,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from "@nestjs/websockets";
import { Server, Socket } from "socket.io";
import { DmMessageEntity } from "./entities/dm-message.entity";

@WebSocketGateway({
  path: "/dm-socket.io",
  cors: { origin: "*" },
})
export class DmGateway implements OnGatewayConnection {
  @WebSocketServer()
  server!: Server;

  handleConnection(client: Socket) {
    const username =
      typeof client.handshake.query?.username === "string"
        ? client.handshake.query.username.trim()
        : "";
    if (username) {
      client.join(`user:${username}`);
    }
  }

  @SubscribeMessage("dm:join")
  handleJoin(client: Socket, username: string) {
    if (typeof username === "string" && username.trim()) {
      client.join(`user:${username.trim()}`);
    }
  }

  @SubscribeMessage("dm:typing")
  handleTyping(_client: Socket, payload: { from?: string; to?: string; typing?: boolean }) {
    if (payload?.from && payload?.to) {
      this.server?.to(`user:${payload.to}`).emit("dm:typing", {
        from: payload.from,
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
}
