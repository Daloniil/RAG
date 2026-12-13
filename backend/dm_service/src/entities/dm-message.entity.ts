import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
} from "typeorm";

export interface DmAttachment {
  url: string;
  contentType: string;
  sha256: string;
}

export interface DmTaskRef {
  id: number;
  title: string;
  status: string;
  priority: string;
}

export interface DmReplyPreview {
  id: number;
  sender_username: string;
  content: string;
}

@Entity({ name: "dm_messages" })
export class DmMessageEntity {
  @PrimaryGeneratedColumn()
  id!: number;

  @Column({ type: "integer", nullable: true })
  sender_id!: number | null;

  @Column({ type: "integer", nullable: true })
  recipient_id!: number | null;

  @Column({ type: "varchar", length: 64 })
  sender_username!: string;

  @Column({ type: "varchar", length: 64 })
  recipient_username!: string;

  @Column({ type: "text", default: "" })
  content!: string;

  @Column({ type: "jsonb", default: () => "'[]'::jsonb" })
  attachments!: DmAttachment[];

  @Column({ type: "jsonb", default: () => "'[]'::jsonb" })
  task_refs!: DmTaskRef[];

  @Column({ type: "integer", nullable: true })
  reply_to_id!: number | null;

  @Column({ type: "jsonb", nullable: true })
  reply_preview!: DmReplyPreview | null;

  @Column({ type: "jsonb", default: () => "'{}'::jsonb" })
  reactions!: Record<string, string[]>;

  @Column({ type: "varchar", length: 64, nullable: true })
  forwarded_from!: string | null;

  @Column({ type: "timestamptz", nullable: true })
  edited_at!: Date | null;

  @Column({ type: "timestamptz", nullable: true })
  read_at!: Date | null;

  @CreateDateColumn({ type: "timestamptz" })
  created_at!: Date;
}
