import type { SeedListArgs } from '../types/index.ts';
import { getStackLocation } from '../utils/stack.ts';

/** Print the scenarios and the logins of their personas */
export async function seedList({
  json,
  markdown,
}: SeedListArgs): Promise<void> {
  const { scenarios } = await import('@beabee/test-utils/seed');
  const stack = getStackLocation();
  const list = Object.entries(scenarios).map(
    ([name, { description, personas }]) => ({
      name,
      description,
      personas: personas(stack.name).map(({ email, password }) => ({
        email,
        password,
      })),
    })
  );

  if (json) {
    console.log(JSON.stringify(list, null, 2));
  } else if (markdown) {
    console.log('| Scenario | Description | Personas |\n|---|---|---|');
    for (const { name, description, personas } of list) {
      const logins = personas
        .map(({ email, password }) => `\`${email}\` / \`${password}\``)
        .join('<br>');
      console.log(`| \`${name}\` | ${description} | ${logins} |`);
    }
  } else {
    for (const { name, description, personas } of list) {
      console.log(`${name}: ${description}`);
      for (const { email, password } of personas) {
        console.log(`  ${email} / ${password}`);
      }
    }
  }
}
