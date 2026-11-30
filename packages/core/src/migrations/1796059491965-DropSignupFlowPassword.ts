import { MigrationInterface, QueryRunner } from 'typeorm';

export class DropSignupFlowPassword1796059491965 implements MigrationInterface {
  name = 'DropSignupFlowPassword1796059491965';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "signup_flow" DROP COLUMN "passwordHash", DROP COLUMN "passwordSalt", DROP COLUMN "passwordIterations", DROP COLUMN "passwordTries"`
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "signup_flow" ADD "passwordHash" character varying NOT NULL DEFAULT '', ADD "passwordSalt" character varying NOT NULL DEFAULT '', ADD "passwordIterations" integer NOT NULL DEFAULT '1000', ADD "passwordTries" integer NOT NULL DEFAULT '0'`
    );
  }
}
