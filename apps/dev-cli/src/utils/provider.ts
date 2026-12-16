/** Fail on an error response; one already gone counts as removed */
export async function expectRemoved(
  response: Response,
  what: string
): Promise<void> {
  if (!response.ok && response.status !== 404) {
    throw new Error(
      `Removing ${what} failed: ${response.status} ${await response.text()}`
    );
  }
}
