import { createRoot } from "solid-js";
import { GetUserResponse } from "@monkeytype/contracts/users";
import Ape from ".";
import { createEffectOn } from "../hooks/effects";
import { isAuthenticated } from "../auth/state";
import { UserDataLoadError } from "../utils/user-data-load-error";

type CacheType = GetUserResponse["data"];

let fetchPromise: Promise<void> | null = null;
let cache: CacheType | undefined = undefined;

export async function fetchUserFromApi(): Promise<CacheType | undefined> {
  await sync();
  return cache;
}

async function sync(): Promise<void> {
  if (!isAuthenticated()) {
    return;
  }

  await download();
}

async function download(): Promise<void> {
  if (cache !== undefined) return;

  fetchPromise ??= (async () => {
    const response = await Ape.users.get();

    if (response.status !== 200) {
      throw new UserDataLoadError(
        `${response.body.message} (user)`,
        response.status,
      );
    }

    cache = response.body.data;
  })();

  try {
    await fetchPromise;
  } finally {
    fetchPromise = null;
  }
}

/**
 * Whether the backend has no user for the auth provider's signed in account
 * yet. For auth providers to call before they report the account signed in;
 * the user data load then reuses the response. Any other failure is left for
 * that load to report.
 */
export async function isUserMissing(): Promise<boolean> {
  try {
    await download();
    return false;
  } catch (e) {
    return e instanceof UserDataLoadError && e.responseCode === 404;
  }
}

/**
 * Drops the cached response, so the next read downloads again. The cache only
 * shares one request between a load's readers (user, tags, filter presets).
 */
export function clearUserResponse(): void {
  cache = undefined;
  fetchPromise = null;
}

// clear cache + reset promise on logout
createRoot(() =>
  createEffectOn(isAuthenticated, (isAuthenticated) => {
    if (!isAuthenticated) {
      clearUserResponse();
    }
  }),
);
