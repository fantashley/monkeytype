import type { User, UserManager } from "oidc-client-ts";
import { envConfig } from "virtual:env-config";

import { isUserMissing } from "../../ape/user";
import { createUserManager } from "../../oidc-user-manager";
import { showErrorNotification } from "../../states/notifications";
import { AuthError, AuthProvider, AuthUser } from "./types";

/** The only auth method: signing in at the identity provider. */
const OIDC_METHOD = "oidc";

// renew the id token if it expires within this time
const TOKEN_EXPIRY_BUFFER_SECONDS = 60;

let manager: UserManager | undefined;
let currentUser: AuthUser | null = null;
let onUserChange: Parameters<AuthProvider["init"]>[0] | undefined;
let renewPromise: Promise<User | null> | undefined;

/**
 * An external OpenID Connect provider as the auth provider. It owns the
 * accounts: they can't be created, deleted or changed from here.
 */
export const oidcAuthProvider: AuthProvider = {
  get methods() {
    return [
      {
        id: OIDC_METHOD,
        display: envConfig.oidc.displayName,
        fa: { icon: "fa-id-card" as const },
      },
    ];
  },

  async init(callback) {
    try {
      if (envConfig.oidc.authority === "" || envConfig.oidc.clientId === "") {
        throw new Error("OIDC authority or client id missing");
      }
      manager = await createUserManager();
      onUserChange = callback;
      currentUser = null;

      if (isRedirectCallback()) {
        try {
          await manager.signinRedirectCallback();
        } catch (e) {
          console.error("OIDC sign in failed", e);
        }
        window.history.replaceState(null, "", "/login");
      }

      manager.events.addUserSignedOut(async () => {
        await clearUser();
      });

      window.addEventListener("storage", (event) => {
        if (event.key?.startsWith("oidc.user:") === true) {
          void handleStoredUserChange();
        }
      });

      let user = await manager.getUser();
      if (user?.expired === true) {
        user = await renewToken();
        if (user === null) await manager.removeUser();
      }

      currentUser = toAuthUser(user);
      // the identity provider doesn't know who signed up here
      const isNewUser = currentUser !== null && (await isUserMissing());
      // reads the user again: a failed token renewal signs out meanwhile
      callback(currentUser, { isNewUser });
    } catch (e) {
      manager = undefined;
      currentUser = null;
      throw e;
    }
  },

  getUser() {
    return currentUser;
  },

  async getToken() {
    if (manager === undefined) return null;
    let user = await manager.getUser();
    if (user === null) return null;

    // another tab might have changed the stored account, before or during renewal
    const currentUid = currentUser?.uid;
    const isOtherAccount = (u: User): boolean =>
      currentUid !== undefined && u.profile.sub !== currentUid;

    if (isOtherAccount(user)) {
      window.location.reload();
      return null;
    }

    const expiresAt = user.profile.exp;
    if (expiresAt - TOKEN_EXPIRY_BUFFER_SECONDS < Date.now() / 1000) {
      user = await renewToken();
      if (user === null) {
        await clearUser();
        return null;
      }
      if (isOtherAccount(user)) {
        window.location.reload();
        return null;
      }
    }

    return user.id_token ?? null;
  },

  /**
   * Redirects to the identity provider.
   * Always asks the user to authenticate again, tokens revoked by the backend
   * are rejected based on the time of the last authentication.
   */
  async signIn() {
    await requireManager().signinRedirect({ prompt: "login" });
    // only gets here when the browser restores this page (back button)
    throw new AuthError("unknown", "Sign in cancelled");
  },

  async signOut() {
    await clearUser();
  },

  /**
   * Signs in again in a popup to get a fresh token, required by sensitive endpoints.
   */
  async reauthenticate() {
    const userManager = requireManager();
    const storedUser = await userManager.getUser();

    const user = await userManager.signinPopup({ prompt: "login", max_age: 0 });

    if (storedUser !== null && user.profile.sub !== storedUser.profile.sub) {
      await userManager.storeUser(storedUser);
      throw new Error("Signed in with a different account");
    }
  },

  createUser: unsupported,
  deleteUser: unsupported,
  addMethod: unsupported,
  removeMethod: unsupported,
};

async function unsupported(): Promise<never> {
  throw new AuthError(
    "unknown",
    `Accounts are managed by ${envConfig.oidc.displayName}`,
  );
}

function requireManager(): UserManager {
  if (manager === undefined) throw new Error("Authentication uninitialized");
  return manager;
}

function isRedirectCallback(): boolean {
  const params = new URLSearchParams(window.location.search);
  return (
    window.location.pathname === "/login" &&
    params.has("state") &&
    (params.has("code") || params.has("error"))
  );
}

function toAuthUser(user: User | null): AuthUser | null {
  if (user === null || user.expired === true) return null;
  const email = user.profile.email ?? null;
  return {
    uid: user.profile.sub,
    email,
    // email verification is handled by the identity provider
    emailVerified: true,
    methods: [{ id: OIDC_METHOD, email }],
  };
}

/**
 * The user is stored in localStorage, which is shared between tabs. Reload if
 * another tab signed in with a different account or signed out, so this tab
 * doesn't send requests for one account while showing the data of another.
 */
async function handleStoredUserChange(): Promise<void> {
  if (manager === undefined) return;
  const storedUid = toAuthUser(await manager.getUser())?.uid;
  if (storedUid === currentUser?.uid) return;
  window.location.reload();
}

async function clearUser(): Promise<void> {
  await manager?.removeUser();
  currentUser = null;
  onUserChange?.(null);
}

async function renewToken(): Promise<User | null> {
  if (manager === undefined) return null;
  renewPromise ??= manager
    .signinSilent()
    .catch((e: unknown) => {
      console.error("Failed to renew OIDC token", e);
      return null;
    })
    .then((user) => {
      // inside the shared promise, so concurrent callers notify only once
      if (user === null) {
        showErrorNotification("Your session expired, please sign in again");
      }
      return user;
    })
    .finally(() => {
      renewPromise = undefined;
    });
  return renewPromise;
}
