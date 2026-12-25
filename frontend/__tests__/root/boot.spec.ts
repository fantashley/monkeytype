import { beforeEach, describe, it, expect, vi } from "vitest";

const { config, auth } = vi.hoisted(() => ({
  config: Promise.withResolvers<undefined>(),
  auth: Promise.withResolvers<undefined>(),
}));

vi.mock("../../src/ts/config/lifecycle", () => ({
  loadFromLocalStorage: vi.fn(async () => config.promise),
}));
vi.mock("../../src/ts/auth/actions", () => ({
  startAuth: vi.fn(async () => auth.promise),
}));
vi.mock("../../src/ts/auth/providers/firebase", () => ({
  firebaseAuthProvider: { name: "firebase" },
}));
vi.mock("../../src/ts/auth/providers/oidc", () => ({
  oidcAuthProvider: { name: "oidc" },
}));
vi.mock("../../src/ts/cookies", () => ({
  getAcceptedCookies: () => null,
  activateWhatsAccepted: vi.fn(),
}));
vi.mock("../../src/ts/states/modals", () => ({ showModal: vi.fn() }));
vi.mock("../../src/ts/utils/version", () => ({
  fetchLatestVersion: vi.fn(async () => null),
}));
vi.mock("../../src/ts/elements/merch-banner", () => ({
  showIfNotClosedBefore: vi.fn(),
}));
vi.mock("../../src/ts/elements/psa", () => ({ init: vi.fn() }));
vi.mock("../../src/ts/states/connection", () => ({ initConnection: vi.fn() }));
vi.mock("../../src/ts/ape/server-configuration", () => ({
  sync: vi.fn(async () => undefined),
}));
vi.mock("../../src/ts/utils/env", () => ({
  isDevEnvironment: () => false,
  isSelfHosted: vi.fn(() => false),
  isOidcAuth: vi.fn(() => false),
}));

import * as ServerConfiguration from "../../src/ts/ape/server-configuration";
import { boot } from "../../src/ts/boot";
import { loadFromLocalStorage } from "../../src/ts/config/lifecycle";
import { startAuth } from "../../src/ts/auth/actions";
import * as MerchBanner from "../../src/ts/elements/merch-banner";
import * as Psa from "../../src/ts/elements/psa";
import { initConnection } from "../../src/ts/states/connection";
import { isAppReady } from "../../src/ts/states/core";
import { showModal } from "../../src/ts/states/modals";
import { isOidcAuth, isSelfHosted } from "../../src/ts/utils/env";

describe("boot", () => {
  beforeEach(() => vi.clearAllMocks());

  it("starts the config load and auth, then waits for both before the app is ready", async () => {
    const booted = boot();

    // started before awaiting, so the first auth state change shows PSAs
    expect(initConnection).toHaveBeenCalledOnce();
    expect(Psa.init).toHaveBeenCalledOnce();
    expect(loadFromLocalStorage).toHaveBeenCalledOnce();
    expect(startAuth).toHaveBeenCalledExactlyOnceWith({ name: "firebase" });
    expect(showModal).toHaveBeenCalledWith("Cookies");

    auth.resolve(undefined);
    await Promise.resolve();
    expect(isAppReady()).toBe(false);

    config.resolve(undefined);
    await booted;

    expect(isAppReady()).toBe(true);
    expect(MerchBanner.showIfNotClosedBefore).toHaveBeenCalledOnce();
    expect(ServerConfiguration.sync).toHaveBeenCalledOnce();
  });

  it("starts OIDC auth without the cookie modal and merch banner when self hosted", async () => {
    vi.mocked(isOidcAuth).mockReturnValue(true);
    vi.mocked(isSelfHosted).mockReturnValue(true);

    await boot();

    expect(startAuth).toHaveBeenCalledExactlyOnceWith({ name: "oidc" });
    expect(showModal).not.toHaveBeenCalled();
    expect(MerchBanner.showIfNotClosedBefore).not.toHaveBeenCalled();
  });
});
