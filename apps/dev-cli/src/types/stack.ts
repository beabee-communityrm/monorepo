/** A checkout's stack: its Compose project and `<name>.localhost` host */
export interface StackLocation {
  /** The checkout's directory name, reduced to `[a-z0-9-]` */
  name: string;
  /** The checkout's root directory */
  root: string;
}

/** The host ports a stack publishes, by the variable that sets each one */
export interface StackPorts {
  ROUTER_PORT: number;
  MAIL_PORT: number;
  DB_PORT: number;
  BEABEE_MINIO_PORT_ADMIN: number;
  BEABEE_MINIO_PORT_CONSOLE: number;
  VITE_DEV_SERVER_PORT: number;
  EMBED_HOST_PORT: number;
  KEYCLOAK_PORT: number;
}

/** A container's `HostConfig.PortBindings`, as `docker inspect` prints it */
export type DockerPortBindings = Record<
  string,
  { HostPort: string }[] | null
> | null;

export interface Stack extends StackLocation {
  ports: StackPorts;
}

export interface StackUpArgs {
  /** Remove the stack's volumes first */
  fresh: boolean;
  /** Integrations to enable, e.g. `maptiler,sendgrid`; the last run's if not given */
  integrations?: string;
  /** The developer's settings, `~/.config/beabee/env.local` if not given */
  envLocal?: string;
  /** The scenario to write to the database once the stack is up, or `none`; `dev` if not given */
  scenario?: string;
  /** Load the database in `SOURCE_DATABASE_URL`, anonymised, instead of a scenario */
  fromSource: boolean;
  /** Load this dump instead of a scenario */
  fromDump?: string;
}

export interface StackUrlArgs {
  /** Print the `yarn dev` server's URL instead of the router's */
  vite: boolean;
}

/** An email and password that log in to a stack */
export interface StackLogin {
  email: string;
  password: string;
}

export interface StackDestroyArgs {
  /** Delete the stack's objects in the providers' accounts without asking */
  yes: boolean;
}
