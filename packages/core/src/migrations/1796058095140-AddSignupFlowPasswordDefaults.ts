import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddSignupFlowPasswordDefaults1796058095140 implements MigrationInterface {
  name = 'AddSignupFlowPasswordDefaults1796058095140';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "signup_flow" ALTER COLUMN "passwordHash" SET DEFAULT '', ALTER COLUMN "passwordSalt" SET DEFAULT ''`
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "signup_flow" ALTER COLUMN "passwordHash" DROP DEFAULT, ALTER COLUMN "passwordSalt" DROP DEFAULT`
    );
  }
}
