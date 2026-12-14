import { MigrationInterface, QueryRunner } from 'typeorm';

export class SplitPaymentAccounts1796042538775 implements MigrationInterface {
  name = 'SplitPaymentAccounts1796042538775';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // The provider that collects a contribution can't be derived for these
    const unclassified: { id: string }[] = await queryRunner.query(
      `SELECT c."id" FROM "contact" c
       LEFT JOIN "contact_contribution" cc ON cc."contactId" = c."id"
       WHERE (c."contributionType" = 'Automatic' AND cc."method" IS NULL)
          OR (c."contributionType" = 'Manual' AND cc."subscriptionId" IS NOT NULL)`
    );
    if (unclassified.length > 0) {
      throw new Error(
        'Cannot tell who collects the contribution of contact(s) ' +
          unclassified.map((c) => c.id).join(', ') +
          '. An Automatic contribution needs a payment method and a Manual ' +
          'one must not have a subscription: correct these contacts, then ' +
          'run the migration again'
      );
    }

    await queryRunner.query(
      `INSERT INTO "contact_contribution" ("contactId")
       SELECT c."id" FROM "contact" c
       WHERE NOT EXISTS (
         SELECT 1 FROM "contact_contribution" cc WHERE cc."contactId" = c."id"
       )`
    );

    await queryRunner.query(
      `CREATE TABLE "contact_payment_account" ("contactId" uuid NOT NULL, "provider" character varying NOT NULL, "customerId" character varying, "mandateId" character varying, "method" character varying, CONSTRAINT "PK_033ce5de7469a370a6672e8a281" PRIMARY KEY ("contactId", "provider"))`
    );
    await queryRunner.query(
      `ALTER TABLE "contact_payment_account" ADD CONSTRAINT "FK_7848b58b6f845f94752001a3a17" FOREIGN KEY ("contactId") REFERENCES "contact"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`
    );

    // A row with a method is an account at that method's provider. One
    // without a method that holds a Stripe customer is a Stripe account from
    // a one-time donation; its mandate column is a manual source if the
    // contribution is manual. A manual contributor's manual account holds
    // the method, so this account keeps its mandate without one
    await queryRunner.query(
      `INSERT INTO "contact_payment_account" ("contactId", "provider", "customerId", "mandateId", "method")
       SELECT
         cc."contactId",
         CASE WHEN cc."method" = 'gc_direct-debit' THEN 'gocardless' ELSE 'stripe' END,
         cc."customerId",
         CASE
           WHEN cc."method" IS NULL AND c."contributionType" = 'Manual' THEN NULL
           ELSE cc."mandateId"
         END,
         CASE WHEN c."contributionType" <> 'Manual' THEN cc."method" END
       FROM "contact_contribution" cc
       INNER JOIN "contact" c ON c."id" = cc."contactId"
       WHERE cc."method" IS NOT NULL OR cc."customerId" LIKE 'cus\\_%'`
    );

    // Every manual contributor has a manual account, which holds the
    // reference and source of a row without a method
    await queryRunner.query(
      `INSERT INTO "contact_payment_account" ("contactId", "provider", "customerId", "mandateId", "method")
       SELECT
         cc."contactId",
         'manual',
         CASE
           WHEN cc."method" IS NULL AND cc."customerId" NOT LIKE 'cus\\_%' THEN cc."customerId"
         END,
         CASE WHEN cc."method" IS NULL THEN cc."mandateId" END,
         'manual'
       FROM "contact_contribution" cc
       INNER JOIN "contact" c ON c."id" = cc."contactId"
       WHERE c."contributionType" = 'Manual'`
    );

    await queryRunner.query(
      `CREATE UNIQUE INDEX "IDX_26f91e6cc82f45db73c7b38aa2" ON "contact_payment_account" ("contactId") WHERE "method" IS NOT NULL`
    );

    await queryRunner.query(
      `ALTER TABLE "contact_contribution" ADD "provider" character varying`
    );
    await queryRunner.query(
      `ALTER TABLE "contact_contribution" ADD "period" character varying`
    );
    await queryRunner.query(
      `ALTER TABLE "contact_contribution" ADD "monthlyAmount" real`
    );
    await queryRunner.query(
      `UPDATE "contact_contribution" cc SET
         "provider" = CASE c."contributionType"
           WHEN 'Manual' THEN 'manual'
           WHEN 'Automatic' THEN
             CASE WHEN cc."method" = 'gc_direct-debit' THEN 'gocardless' ELSE 'stripe' END
         END,
         "period" = c."contributionPeriod",
         "monthlyAmount" = c."contributionMonthlyAmount"
       FROM "contact" c WHERE c."id" = cc."contactId"`
    );

    await queryRunner.query(
      `ALTER TABLE "contact_contribution" DROP COLUMN "method"`
    );
    await queryRunner.query(
      `ALTER TABLE "contact_contribution" DROP COLUMN "customerId"`
    );
    await queryRunner.query(
      `ALTER TABLE "contact_contribution" DROP COLUMN "mandateId"`
    );
    await queryRunner.query(
      `ALTER TABLE "contact" DROP COLUMN "contributionType"`
    );
    await queryRunner.query(
      `ALTER TABLE "contact" DROP COLUMN "contributionPeriod"`
    );
    await queryRunner.query(
      `ALTER TABLE "contact" DROP COLUMN "contributionMonthlyAmount"`
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "contact" ADD "contributionMonthlyAmount" real`
    );
    await queryRunner.query(
      `ALTER TABLE "contact" ADD "contributionPeriod" character varying`
    );
    await queryRunner.query(
      `ALTER TABLE "contact" ADD "contributionType" character varying`
    );
    await queryRunner.query(
      `ALTER TABLE "contact_contribution" ADD "mandateId" character varying`
    );
    await queryRunner.query(
      `ALTER TABLE "contact_contribution" ADD "customerId" character varying`
    );
    await queryRunner.query(
      `ALTER TABLE "contact_contribution" ADD "method" character varying`
    );

    await queryRunner.query(
      `UPDATE "contact" c SET
         "contributionType" = CASE
           WHEN cc."provider" IS NULL THEN 'None'
           WHEN cc."provider" = 'manual' THEN 'Manual'
           ELSE 'Automatic'
         END,
         "contributionPeriod" = cc."period",
         "contributionMonthlyAmount" = cc."monthlyAmount"
       FROM "contact_contribution" cc WHERE cc."contactId" = c."id"`
    );
    await queryRunner.query(
      `ALTER TABLE "contact" ALTER COLUMN "contributionType" SET NOT NULL`
    );

    // One row only holds one account: keep the one with the payment method,
    // otherwise the one that collects the contribution. A manual
    // contribution is a row without a method
    await queryRunner.query(
      `UPDATE "contact_contribution" cc SET
         "customerId" = a."customerId",
         "mandateId" = a."mandateId",
         "method" = NULLIF(a."method", 'manual')
       FROM (
         SELECT DISTINCT ON (cpa."contactId") cpa.*
         FROM "contact_payment_account" cpa
         INNER JOIN "contact_contribution" cc2 ON cc2."contactId" = cpa."contactId"
         ORDER BY cpa."contactId", cpa."method" IS NULL, cpa."provider" IS DISTINCT FROM cc2."provider"
       ) a
       WHERE a."contactId" = cc."contactId"`
    );

    await queryRunner.query(
      `ALTER TABLE "contact_contribution" DROP COLUMN "monthlyAmount"`
    );
    await queryRunner.query(
      `ALTER TABLE "contact_contribution" DROP COLUMN "period"`
    );
    await queryRunner.query(
      `ALTER TABLE "contact_contribution" DROP COLUMN "provider"`
    );
    await queryRunner.query(
      `ALTER TABLE "contact_payment_account" DROP CONSTRAINT "FK_7848b58b6f845f94752001a3a17"`
    );
    await queryRunner.query(`DROP TABLE "contact_payment_account"`);
  }
}
