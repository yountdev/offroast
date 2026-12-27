interface Turnstile {
  render(el: HTMLElement, options: Record<string, unknown>): string;
  reset(id: string): void;
}

const SRC = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
const WAIT = 20_000;
/** The server only accepts tokens made for this form. */
export const TURNSTILE_ACTION = "sign-in";

/** Shows the spam check inside a form. Turnstile adds its token to the form as `cf-turnstile-response`. */
export function mountTurnstile(el: HTMLElement, siteKey: string) {
  let id: string | undefined;
  let token = false;
  let failed = false;
  let unavailable = false;
  let solving = false;
  const api = () => (window as unknown as { turnstile?: Turnstile }).turnstile;

  const script = document.createElement("script");
  script.src = SRC;
  script.onerror = () => (unavailable = true);
  script.onload = () => {
    id = api()?.render(el, {
      sitekey: siteKey,
      action: TURNSTILE_ACTION,
      appearance: "interaction-only",
      "before-interactive-callback": () => (solving = true),
      "after-interactive-callback": () => (solving = false),
      callback: () => (token = true),
      "expired-callback": () => (token = false),
      "error-callback": () => {
        failed = true;
      },
    });
  };
  document.head.appendChild(script);

  return {
    /** Resolves true once there's a token to send. */
    async ready() {
      let deadline = Date.now() + WAIT;
      while (!token && !failed && !unavailable && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 100));
        // Someone working through a challenge gets as long as they need.
        if (solving) deadline = Date.now() + WAIT;
      }
      return token;
    },
    /** Each token works once. */
    reset() {
      token = false;
      failed = false;
      solving = false;
      if (id) api()?.reset(id);
    },
  };
}
