import type { MatomoCommand } from '#type/matomo';

declare global {
  interface Window {
    /** Matomo's command queue, replaced by a tracker proxy once matomo.js loads */
    _paq?: { push: (command: MatomoCommand) => void };
  }
}
