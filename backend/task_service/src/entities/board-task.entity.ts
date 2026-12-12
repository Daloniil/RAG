import {
  Column,
  CreateDateColumn,
  Entity,
  OneToMany,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from "typeorm";
import { BoardTaskCommentEntity } from "./board-task-comment.entity";

export interface TaskAttachment {
  url: string;
  contentType: string;
  sha256: string;
}

@Entity({ name: "board_tasks" })
export class BoardTaskEntity {
  @PrimaryGeneratedColumn()
  id!: number;

  @Column({ type: "varchar", length: 200 })
  title!: string;

  @Column({ type: "text", default: "" })
  description!: string;

  @Column({ type: "varchar", length: 32, default: "todo" })
  status!: string;

  @Column({ type: "varchar", length: 16, default: "medium" })
  priority!: string;

  @Column({ type: "varchar", length: 64, default: "system" })
  creator_username!: string;

  @Column({ type: "varchar", length: 64, nullable: true })
  assignee_username!: string | null;

  @Column({ type: "varchar", length: 32, nullable: true })
  due_date!: string | null;

  @Column({ type: "jsonb", default: () => "'[]'::jsonb" })
  attachments!: TaskAttachment[];

  @CreateDateColumn({ type: "timestamptz" })
  created_at!: Date;

  @UpdateDateColumn({ type: "timestamptz" })
  updated_at!: Date;

  @OneToMany(() => BoardTaskCommentEntity, (comment) => comment.task)
  comments?: BoardTaskCommentEntity[];
}
