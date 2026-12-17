/** The parts of Keycloak's token response that dev-cli reads */
export interface KeycloakToken {
  access_token: string;
}

/** The parts of a Keycloak user that dev-cli reads */
export interface KeycloakUser {
  id: string;
}
