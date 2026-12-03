import { MigrationInterface, QueryRunner } from 'typeorm';

export class SetManualAccountMethod1796317964952 implements MigrationInterface {
  name = 'SetManualAccountMethod1796317964952';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // Only one account per contact can hold the payment method, and for a
    // manual contributor that is the manual account
    await queryRunner.query(
      `UPDATE "contact_payment_account" a SET "method" = NULL
       FROM "contact_contribution" cc
       WHERE cc."contactId" = a."contactId" AND cc."provider" = 'manual'
         AND a."provider" <> 'manual'`
    );
    await queryRunner.query(
      `UPDATE "contact_payment_account" a SET "method" = 'manual'
       FROM "contact_contribution" cc
       WHERE cc."contactId" = a."contactId" AND cc."provider" = 'manual'
         AND a."provider" = 'manual'`
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `UPDATE "contact_payment_account" SET "method" = NULL WHERE "provider" = 'manual'`
    );
  }
}
