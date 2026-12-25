import { envConfig } from "virtual:env-config";

export function isDevEnvironment(): boolean {
  return envConfig.isDevelopment;
}

export function isSelfHosted(): boolean {
  return envConfig.isSelfHosted;
}

/**
 * true if accounts are managed by an external OpenID Connect provider instead of firebase
 */
export function isOidcAuth(): boolean {
  return envConfig.authProvider === "oidc";
}
