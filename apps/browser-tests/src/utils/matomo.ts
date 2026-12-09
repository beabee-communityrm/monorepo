import { expect, type Page } from "@playwright/test";

/** The commands the page has queued for Matomo. The test stack's Matomo never
 * answers, so window._paq stays a plain array of them. */
export function getMatomoCommands(page: Page): Promise<unknown[][]> {
  return page.evaluate(
    () => (window as unknown as { _paq?: unknown[][] })._paq ?? [],
  );
}

/** Waits until the page has queued this command */
export async function expectMatomoCommand(page: Page, command: unknown[]) {
  await expect.poll(() => getMatomoCommands(page)).toContainEqual(command);
}

/** The URLs of the page views the page has queued, in order */
export async function getTrackedUrls(page: Page): Promise<unknown[]> {
  const commands = await getMatomoCommands(page);
  return commands
    .filter(([method]) => method === "setCustomUrl")
    .map(([, url]) => url);
}
