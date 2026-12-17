import Chance from 'chance';
import { createHmac, randomBytes } from 'node:crypto';

import type {
  ColumnRules,
  Rule,
  TableOptions,
  TableRules,
} from '../../types/index.ts';

// One key per process, so per export: equal values get equal replacements
// within a dump, and no replacement can be traced back without the key
const key = randomBytes(32);

function digest(value: unknown): Buffer {
  return createHmac('sha256', key).update(JSON.stringify(value)).digest();
}

/** Random values seeded by the value */
export function seeded(value: unknown): Chance.Chance {
  return new Chance(digest(value).toString('hex'));
}

export const keep: Rule = (value) => value;

export const nullify: Rule = () => null;

export function fixed(replacement: unknown): Rule {
  return () => replacement;
}

/** A replacement from random values seeded by the original */
export function fake(generate: (chance: Chance.Chance) => unknown): Rule {
  return (_value, { chance }) => generate(chance);
}

// Stripe's and GoCardless's ID prefixes, which code and migrations read the
// provider and object type from
const providerIdPrefixes = [
  ...['cus_', 'sub_', 'pm_', 'src_', 'card_', 'ba_', 'in_', 'pi_', 'ch_'],
  ...['seti_', 'CU', 'MD', 'SB', 'PM', 'BRF', 'BRQ', 'RE'],
];

/** A provider ID with the original's provider prefix, e.g. `cus_1A2B3C4D5E6F` */
export const providerId: Rule = (value) =>
  (providerIdPrefixes.find((prefix) => String(value).startsWith(prefix)) ??
    '') + digest(value).toString('hex', 0, 6).toUpperCase();

const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
let codeNo = 0;

/** A code of two letters and three digits, unique within the export */
export const uniqueCode: Rule = () => {
  codeNo++;
  const block = Math.floor(codeNo / 1000);
  return (
    letters[Math.floor(block / 26)] +
    letters[block % 26] +
    String(codeNo % 1000).padStart(3, '0')
  );
};

/** Rules for the keys of a JSON object; other keys are kept */
export function json(rules: Partial<Record<string, Rule>>): Rule {
  return (value, { row }) => {
    if (typeof value !== 'object' || value === null) return value;
    return Object.fromEntries(
      Object.entries(value).map(([name, item]) => {
        const rule = rules[name];
        return [
          name,
          rule && item !== null && item !== undefined
            ? rule(item, { row, chance: seeded(item) })
            : item,
        ];
      })
    );
  };
}

/** The rules of an entity's table */
export function table<T>(
  columns: ColumnRules<T>,
  options: TableOptions = {}
): TableRules {
  return { columns, ...options };
}

/** A table without personal data, exported as it is */
export const keepTable: TableRules = { columns: {}, otherColumns: keep };
