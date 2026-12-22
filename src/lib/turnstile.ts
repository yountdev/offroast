interface Turnstile {
  render(el: HTMLElement, options: Record<string, unknown>): string;
  reset(id: string): void;
}

const SRC = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
const WAIT = 20_000;

/** Shows the spam check inside a form. Turnstile adds its token to the form as `cf-turnstile-response`. */
export function mountTurnstile(el: HTMLElement, siteKey: string) {
  let id: string | undefined;
  let token = false;
  let failed = false;
  const api = () => (window as unknown as { turnstile?: Turnstile }).turnstile;

  const script = document.createElement("script");
  script.src = SRC;
  script.onerror = () => (failed = true);
  script.onload = () => {
    id = api()?.render(el, {
      sitekey: siteKey,
      action: "sign-in",
      appearance: "interaction-only",
      callback: () => (token = true),
      "expired-callback": () => (token = false),
      "error-callback": () => void (failed = true),
    });
  };
  document.head.appendChild(script);

  return {
    /** Resolves true once there's a token to send. */
    async ready() {
      const deadline = Date.now() + WAIT;
      while (!token && !failed && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 100));
      return token;
    },
    /** Each token works once. */
    reset() {
      token = false;
      failed = false;
      if (id) api()?.reset(id);
    },
  };
}
