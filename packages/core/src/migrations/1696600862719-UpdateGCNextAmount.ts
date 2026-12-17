import { MigrationInterface, QueryRunner } from 'typeorm';

interface PaymentQueryResults {
  id: string;
  data: {
    nextMonthlyAmount: number;
    payFee: boolean;
  };
  contributionPeriod: 'monthly' | 'annually';
}

export class UpdateGCNextAmount1696600862719 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    // Set nextAmount to null if nextMonthlyAmount is null
    queryRunner.query(`
      UPDATE "payment_data" SET "data"="data" || '{"nextAmount": null}'::jsonb
      WHERE "method"='gc_direct-debit' AND "data"->>'nextMonthlyAmount' IS NULL;
    `);

    // Migrate to nextAmount if nextMonthlyAmount is not null
    const results: PaymentQueryResults[] = await queryRunner.query(`
      SELECT c.id, pd."data", c."contributionPeriod" FROM "payment_data" pd INNER JOIN "contact" c ON pd."contactId"=c.id
      WHERE pd."method"='gc_direct-debit' AND pd."data"->>'nextMonthlyAmount' IS NOT NULL;
    `);

    for (const result of results) {
      // The GoCardless chargeable amount, computed here so the migration
      // doesn't depend on app code
      const amount = Math.round(
        result.data.nextMonthlyAmount *
          (result.contributionPeriod === 'annually' ? 12 : 1)
      );
      const fee =
        result.data.payFee && result.contributionPeriod !== 'annually'
          ? 0.2 + amount * 0.01
          : 0;
      const chargeableAmount = Math.round((amount + fee) * 100);

      const nextAmount = {
        monthly: result.data.nextMonthlyAmount,
        charegable: chargeableAmount,
      };

      queryRunner.query(
        `
        UPDATE "payment_data"
        SET "data"=jsonb_set("data", '{nextAmount}', $1)
        WHERE "contactId"=$2 AND "method"='gc_direct-debit';
      `,
        [JSON.stringify(nextAmount), result.id]
      );
    }

    // Remove nextMonthlyAmount
    queryRunner.query(
      `UPDATE "payment_data" SET "data"="data"-'nextMonthlyAmount' WHERE "method"='gc_direct-debit'`
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    queryRunner.query(`
        UPDATE "payment_data"
        SET "data"=jsonb_set(
                "data",
                '{nextMonthlyAmount}',
                "data"->'nextAmount'->'monthly'
            )
        WHERE "method"='gc_direct-debit' AND "data"->'nextAmount' IS NOT NULL;
    `);
    queryRunner.query(`
        UPDATE "payment_data" SET "data"="data" || '{"nextMonthlyAmount": null}'::jsonb
        WHERE "method"='gc_direct-debit' AND "data"->'nextAmount' IS NULL;
    `);
    queryRunner.query(
      `UPDATE "payment_data" SET "data"="data"-'nextAmount' WHERE "method"='gc_direct-debit'`
    );
  }
}
