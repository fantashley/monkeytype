import { beforeEach, describe, expect, it, vi } from "vitest";

const { system, deleteUser } = vi.hoisted(() => ({
  system: { cancelSignUp: vi.fn(), deleteProviderUser: vi.fn() },
  deleteUser: vi.fn(),
}));

vi.mock("../../src/ts/ape", () => ({
  default: { users: { delete: deleteUser } },
}));
vi.mock("../../src/ts/auth/system", () => system);
vi.mock("../../src/ts/utils/env", () => ({
  isDevEnvironment: () => false,
  isOidcAuth: vi.fn(),
}));

import { cancelThirdPartySignUp } from "../../src/ts/auth/actions";
import { setPendingSignUpUser } from "../../src/ts/auth/state";
import { isOidcAuth } from "../../src/ts/utils/env";

describe("cancelThirdPartySignUp", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    system.deleteProviderUser.mockResolvedValue(undefined);
    setPendingSignUpUser({
      uid: "uid",
      email: null,
      emailVerified: true,
      methods: [],
    });
  });

  it("deletes the user the sign up created", async () => {
    vi.mocked(isOidcAuth).mockReturnValue(false);

    await cancelThirdPartySignUp();

    expect(deleteUser).toHaveBeenCalledOnce();
    expect(system.deleteProviderUser).toHaveBeenCalledOnce();
    expect(system.cancelSignUp).toHaveBeenCalledOnce();
  });

  it("only signs out with an external identity provider", async () => {
    vi.mocked(isOidcAuth).mockReturnValue(true);

    await cancelThirdPartySignUp();

    expect(deleteUser).not.toHaveBeenCalled();
    expect(system.deleteProviderUser).not.toHaveBeenCalled();
    expect(system.cancelSignUp).toHaveBeenCalledOnce();
  });
});
