import { ContributionPeriod, isPeriod } from '@beabee/beabee-common';
import OptionsService from '@beabee/core/services/OptionsService';

import {
  ValidateBy,
  ValidationArguments,
  ValidationOptions,
  buildMessage,
} from 'class-validator';

function getMinAmount(period: ContributionPeriod) {
  const minMonthlyAmount = OptionsService.getInt(
    'contribution-min-monthly-amount'
  );

  return period === ContributionPeriod.Monthly
    ? minMonthlyAmount
    : minMonthlyAmount * 12;
}

function getPeriod(
  args: ValidationArguments | undefined
): ContributionPeriod | undefined {
  return args &&
    'period' in args.object &&
    args.object.period &&
    isPeriod(args.object.period)
    ? args.object.period
    : undefined;
}

/**
 * A whole amount of at least the minimum for its period
 * @param hasMinimum Whether the minimum applies to the validated object
 */
export default function IsValidContributionAmount(
  validationOptions?: ValidationOptions,
  hasMinimum: (object: object) => boolean = () => true
): PropertyDecorator {
  return ValidateBy(
    {
      name: 'isValidContributionAmount',
      validator: {
        validate: (value, args) => {
          const period = getPeriod(args);
          return (
            !!period &&
            Number.isInteger(value) &&
            (!hasMinimum(args!.object) || value >= getMinAmount(period))
          );
        },
        defaultMessage: buildMessage((eachPrefix, args) => {
          const period = getPeriod(args);
          return period
            ? eachPrefix +
                `$property must be a whole number of at least ${getMinAmount(period)}`
            : eachPrefix + `must have a valid period`;
        }, validationOptions),
      },
    },
    validationOptions
  );
}
