import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn } from "typeorm";

@Entity({ name: "users", synchronize: false })
export class AuthUserEntity {
  @PrimaryGeneratedColumn()
  id!: number;

  @Column({ type: "varchar", length: 64, unique: true })
  username!: string;

  @Column({ type: "varchar", length: 255, unique: true })
  email!: string;

  @Column({ type: "varchar", length: 255 })
  hashed_password!: string;

  @Column({ type: "text", nullable: true })
  avatar_url!: string | null;

  @Column({ type: "varchar", length: 120, nullable: true })
  position!: string | null;

  @Column({ type: "varchar", length: 120, nullable: true })
  department!: string | null;

  @Column({ type: "text", nullable: true })
  bio!: string | null;

  @CreateDateColumn({ type: "timestamptz" })
  created_at!: Date;
}
