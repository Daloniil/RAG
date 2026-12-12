import {
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from "typeorm";
import { BoardTaskEntity, TaskAttachment } from "./board-task.entity";

@Entity({ name: "board_task_comments" })
export class BoardTaskCommentEntity {
  @PrimaryGeneratedColumn()
  id!: number;

  @Column({ type: "int" })
  task_id!: number;

  @Column({ type: "varchar", length: 64 })
  author_username!: string;

  @Column({ type: "text" })
  content!: string;

  @Column({ type: "jsonb", default: () => "'[]'::jsonb" })
  mentions!: string[];

  @Column({ type: "jsonb", default: () => "'[]'::jsonb" })
  attachments!: TaskAttachment[];

  @CreateDateColumn({ type: "timestamptz" })
  created_at!: Date;

  @ManyToOne(() => BoardTaskEntity, (task) => task.comments, { onDelete: "CASCADE" })
  @JoinColumn({ name: "task_id" })
  task?: BoardTaskEntity;
}
