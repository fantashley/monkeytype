import { JSXElement } from "solid-js";
import { envConfig } from "virtual:env-config";

import { signIn } from "../../../auth/actions";
import { getThirdParties } from "../../../auth/state";
import {
  disableLoginPageInputs,
  enableLoginPageInputs,
  getLoginPageInputsEnabled,
} from "../../../states/login";
import { Button } from "../../common/Button";
import { H3 } from "../../common/Headers";

export function OidcLogin(): JSXElement {
  // the identity provider is the only auth method
  const provider = () => getThirdParties()[0];

  // redirects to the identity provider: only returns when that failed (the
  // sign in action shows the error) or the user came back
  const redirectToProvider = async (): Promise<void> => {
    const method = provider()?.id;
    if (method === undefined) return;
    disableLoginPageInputs();
    try {
      await signIn({ method, rememberMe: true });
    } finally {
      enableLoginPageInputs();
    }
  };

  return (
    <div class="grid w-full grid-cols-1 justify-center gap-2 sm:w-80">
      <H3 text="login" fa={{ icon: "fa-sign-in-alt" }} class="p-0" />
      <Button
        fa={{ icon: "fa-sign-in-alt" }}
        text={`sign in with ${envConfig.oidc.displayName}`}
        onClick={() => void redirectToProvider()}
        disabled={!getLoginPageInputsEnabled()}
      />
    </div>
  );
}
