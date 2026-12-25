import { describe, it, expect, beforeEach, vi } from "vitest";
import type { User } from "oidc-client-ts";

import type { AuthUser } from "../../../src/ts/auth/providers/types";

import { isUserMissing } from "../../../src/ts/ape/user";
import { oidcAuthProvider as Oidc } from "../../../src/ts/auth/providers/oidc";
import { showErrorNotification } from "../../../src/ts/states/notifications";

vi.mock("virtual:env-config", () => ({
  envConfig: {
    authProvider: "oidc",
    oidc: {
      authority: "https://id.example.com",
      clientId: "client",
      scope: "openid profile email",
      displayName: "Example ID",
      accountUrl: "",
    },
  },
}));

const manager = vi.hoisted(() => ({
  getUser: vi.fn(),
  removeUser: vi.fn(),
  storeUser: vi.fn(),
  signinRedirect: vi.fn(),
  signinRedirectCallback: vi.fn(),
  signinSilent: vi.fn(),
  signinPopup: vi.fn(),
  events: { addUserSignedOut: vi.fn() },
}));

vi.mock("../../../src/ts/states/notifications", () => ({
  showErrorNotification: vi.fn(),
}));

vi.mock("../../../src/ts/ape/user", () => ({
  isUserMissing: vi.fn(),
}));

vi.mock("../../../src/ts/oidc-user-manager", () => ({
  createUserManager: async () => manager,
}));

function createUser(sub: string, expiresInSeconds = 3600): User {
  const exp = Math.floor(Date.now() / 1000) + expiresInSeconds;
  return {
    id_token: `token-${sub}-${exp}`,
    expired: expiresInSeconds <= 0,
    profile: { sub, exp },
  } as unknown as User;
}

function authUser(uid: string): AuthUser {
  return {
    uid,
    email: null,
    emailVerified: true,
    methods: [{ id: "oidc", email: null }],
  };
}

describe("oidc", () => {
  const callback = vi.fn();

  beforeEach(async () => {
    vi.resetAllMocks();
    vi.mocked(isUserMissing).mockResolvedValue(false);
    manager.getUser.mockResolvedValue(createUser("uid1"));
    window.history.replaceState(null, "", "/");
    await Oidc.init(callback);
    callback.mockClear();
  });

  describe("init", () => {
    it("restores a stored user", async () => {
      await Oidc.init(callback);

      expect(Oidc.getUser()).toEqual(authUser("uid1"));
      expect(callback).toHaveBeenCalledExactlyOnceWith(authUser("uid1"), {
        isNewUser: false,
      });
    });

    it("reports an account without a user as new", async () => {
      vi.mocked(isUserMissing).mockResolvedValue(true);

      await Oidc.init(callback);

      expect(callback).toHaveBeenCalledExactlyOnceWith(authUser("uid1"), {
        isNewUser: true,
      });
    });

    it("doesn't report a user signed out while it was looked up", async () => {
      vi.mocked(isUserMissing).mockImplementation(async () => {
        await Oidc.signOut();
        return false;
      });

      await Oidc.init(callback);

      expect(callback).toHaveBeenLastCalledWith(null, { isNewUser: false });
    });

    it("throws when it can't start", async () => {
      manager.getUser.mockRejectedValue(new Error("storage unavailable"));

      await expect(Oidc.init(callback)).rejects.toThrow("storage unavailable");
      expect(Oidc.getUser()).toBeNull();
      await expect(Oidc.getToken()).resolves.toBeNull();
    });

    it("reports no user when signed out", async () => {
      manager.getUser.mockResolvedValue(null);

      await Oidc.init(callback);

      expect(callback).toHaveBeenCalledWith(null, { isNewUser: false });
      expect(Oidc.getUser()).toBeNull();
    });

    it("completes the redirect sign in", async () => {
      window.history.replaceState(null, "", "/login?code=abc&state=xyz");

      await Oidc.init(callback);

      expect(manager.signinRedirectCallback).toHaveBeenCalled();
      expect(window.location.pathname + window.location.search).toEqual(
        "/login",
      );
      expect(callback).toHaveBeenCalledWith(authUser("uid1"), {
        isNewUser: false,
      });
    });

    it("drops an expired user that can't be renewed", async () => {
      manager.getUser.mockResolvedValue(createUser("uid1", -10));
      manager.signinSilent.mockRejectedValue(new Error("login required"));

      await Oidc.init(callback);

      expect(manager.removeUser).toHaveBeenCalled();
      expect(callback).toHaveBeenCalledWith(null, { isNewUser: false });
      expect(showErrorNotification).toHaveBeenCalledWith(
        "Your session expired, please sign in again",
      );
    });

    it("does not notify when there is no stored user", async () => {
      manager.getUser.mockResolvedValue(null);

      await Oidc.init(callback);

      expect(showErrorNotification).not.toHaveBeenCalled();
    });
  });

  describe("getToken", () => {
    it("returns the id token", async () => {
      const user = createUser("uid1");
      manager.getUser.mockResolvedValue(user);

      await expect(Oidc.getToken()).resolves.toEqual(user.id_token);
      expect(manager.signinSilent).not.toHaveBeenCalled();
    });

    it("renews a token that is about to expire, once for concurrent calls", async () => {
      const renewed = createUser("uid1");
      manager.getUser.mockResolvedValue(createUser("uid1", 10));
      manager.signinSilent.mockResolvedValue(renewed);

      const tokens = await Promise.all([Oidc.getToken(), Oidc.getToken()]);

      expect(tokens).toEqual([renewed.id_token, renewed.id_token]);
      expect(manager.signinSilent).toHaveBeenCalledOnce();
    });

    it("signs out if the token can't be renewed", async () => {
      manager.getUser.mockResolvedValue(createUser("uid1", 10));
      manager.signinSilent.mockRejectedValue(new Error("login required"));

      await expect(Oidc.getToken()).resolves.toBeNull();
      expect(manager.removeUser).toHaveBeenCalled();
      expect(callback).toHaveBeenCalledWith(null);
      expect(Oidc.getUser()).toBeNull();
      expect(showErrorNotification).toHaveBeenCalledWith(
        "Your session expired, please sign in again",
      );
    });
  });

  it("notifies once when concurrent calls share a failed renewal", async () => {
    manager.getUser.mockResolvedValue(createUser("uid1", 10));
    manager.signinSilent.mockRejectedValue(new Error("login required"));

    await Promise.all([Oidc.getToken(), Oidc.getToken()]);

    expect(manager.signinSilent).toHaveBeenCalledOnce();
    expect(showErrorNotification).toHaveBeenCalledOnce();
  });

  describe("account changes in other tabs", () => {
    const reloadMock = vi.fn();

    beforeEach(() => {
      reloadMock.mockReset();
      vi.spyOn(window.location, "reload").mockImplementation(reloadMock);
    });

    it("does not use the token of another account", async () => {
      manager.getUser.mockResolvedValue(createUser("uid2"));

      await expect(Oidc.getToken()).resolves.toBeNull();
      expect(reloadMock).toHaveBeenCalled();
    });

    it("does not use a token renewed for another account", async () => {
      manager.getUser.mockResolvedValue(createUser("uid1", 10));
      manager.signinSilent.mockResolvedValue(createUser("uid2"));

      await expect(Oidc.getToken()).resolves.toBeNull();
      expect(manager.signinSilent).toHaveBeenCalled();
      expect(reloadMock).toHaveBeenCalled();
    });

    it("reloads when another tab signs in with a different account", async () => {
      manager.getUser.mockResolvedValue(createUser("uid2"));

      window.dispatchEvent(
        new StorageEvent("storage", {
          key: "oidc.user:https://id.example.com:client",
        }),
      );

      await vi.waitFor(() => expect(reloadMock).toHaveBeenCalled());
    });

    it("reloads when another tab signs out", async () => {
      manager.getUser.mockResolvedValue(null);

      window.dispatchEvent(
        new StorageEvent("storage", {
          key: "oidc.user:https://id.example.com:client",
        }),
      );

      await vi.waitFor(() => expect(reloadMock).toHaveBeenCalled());
    });

    it("ignores token renewals of the same account", async () => {
      manager.getUser.mockResolvedValue(createUser("uid1"));

      window.dispatchEvent(
        new StorageEvent("storage", {
          key: "oidc.user:https://id.example.com:client",
        }),
      );
      await new Promise((resolve) => setTimeout(resolve, 10));

      expect(reloadMock).not.toHaveBeenCalled();
    });
  });

  describe("reauthenticate", () => {
    it("forces a new sign in", async () => {
      manager.signinPopup.mockResolvedValue(createUser("uid1"));

      await Oidc.reauthenticate({ method: "oidc" });

      expect(manager.signinPopup).toHaveBeenCalledWith({
        prompt: "login",
        max_age: 0,
      });
    });

    it("rejects a different account and keeps the current one", async () => {
      const current = createUser("uid1");
      manager.getUser.mockResolvedValue(current);
      manager.signinPopup.mockResolvedValue(createUser("uid2"));

      await expect(Oidc.reauthenticate({ method: "oidc" })).rejects.toThrow(
        "Signed in with a different account",
      );
      expect(manager.storeUser).toHaveBeenCalledWith(current);
    });
  });

  it("asks the user to authenticate when signing in", async () => {
    // resolves when the browser restores the page after the redirect
    await expect(
      Oidc.signIn({ method: "oidc", rememberMe: true }),
    ).rejects.toThrow("Sign in cancelled");

    expect(manager.signinRedirect).toHaveBeenCalledWith({ prompt: "login" });
  });

  it("signs out locally", async () => {
    await Oidc.signOut();

    expect(manager.removeUser).toHaveBeenCalled();
    expect(callback).toHaveBeenCalledWith(null);
    expect(Oidc.getUser()).toBeNull();
    expect(showErrorNotification).not.toHaveBeenCalled();
  });
});
