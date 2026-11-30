import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddSignupFlowLoginOnConfirm1796035733857 implements MigrationInterface {
  name = 'AddSignupFlowLoginOnConfirm1796035733857';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "signup_flow" ADD "loginOnConfirm" boolean NOT NULL DEFAULT false`
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "signup_flow" DROP COLUMN "loginOnConfirm"`
    );
  }
}
