/** Something a stack created in a provider's account */
export interface ProviderObject {
  provider: string;
  /** What it is, e.g. its email, for the list before deleting */
  label: string;
  remove(): Promise<void>;
}
