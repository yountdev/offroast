import { readFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";

const FIELDS = ["description", "action", "enabled", "expression", "ratelimit", "action_parameters"];
const pick = (rule) => Object.fromEntries(FIELDS.filter((f) => rule[f] !== undefined).map((f) => [f, rule[f]]));
const comparable = (rule) => ({
  ...rule,
  ...(rule.ratelimit && {
    ratelimit: { ...rule.ratelimit, characteristics: [...rule.ratelimit.characteristics].sort() },
  }),
});

/** What would change in one phase. `unknown` rules are live but not in the file, and applying would delete them. */
export function compare(wanted, live) {
  const current = live.map(pick);
  return {
    same: isDeepStrictEqual(wanted.map(comparable), current.map(comparable)),
    current,
    unknown: current.filter((rule) => !wanted.some((w) => w.description === rule.description)),
  };
}

/** Compares every phase before changing any. Returns true when Cloudflare matches the file. */
export async function run(command, rules, request, log = console.log) {
  const phases = [];
  for (const [phase, wanted] of Object.entries(rules))
    phases.push({ phase, wanted, ...compare(wanted, (await request("GET", phase))?.rules ?? []) });

  for (const { phase, wanted, same, current } of phases) {
    log(
      same
        ? `${phase}: up to date`
        : `${phase}: differs\nLive now:\n${JSON.stringify(current, null, 2)}\nIn the file:\n${JSON.stringify(wanted, null, 2)}`,
    );
  }
  const changed = phases.filter((p) => !p.same);
  if (command === "check" || !changed.length) return !changed.length;

  const unknown = changed.flatMap((p) => p.unknown.map((rule) => `${p.phase}: ${rule.description || rule.expression}`));
  if (unknown.length)
    throw new Error(
      `Applying would delete rules that aren't in the file. Add or remove them first:\n${unknown.join("\n")}`,
    );

  for (const { phase, wanted } of changed) {
    const result = await request("PUT", phase, { rules: wanted });
    if (!compare(wanted, result?.rules ?? []).same)
      throw new Error(`${phase}: Cloudflare saved something different. Run check.`);
    log(`${phase}: applied`);
  }
  return true;
}

if (import.meta.main) {
  const command = process.argv[2];
  const { CLOUDFLARE_ZONE_ID: zone, CLOUDFLARE_API_TOKEN: token } = process.env;
  if (!["check", "apply"].includes(command) || !zone || !token) {
    console.error(
      "Usage: CLOUDFLARE_ZONE_ID=... CLOUDFLARE_API_TOKEN=... node scripts/cloudflare-rules.mjs check|apply",
    );
    process.exit(2);
  }
  const request = async (method, phase, body) => {
    const res = await fetch(`https://api.cloudflare.com/client/v4/zones/${zone}/rulesets/phases/${phase}/entrypoint`, {
      method,
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: body && JSON.stringify(body),
    });
    // A phase that has never had a rule.
    if (method === "GET" && res.status === 404) return null;
    const json = await res.json();
    if (!json.success)
      throw new Error(`${method} ${phase}: ${res.status} ${json.errors?.map((e) => e.message).join(", ")}`);
    return json.result;
  };
  const rules = JSON.parse(readFileSync(new URL("../cloudflare/rules.json", import.meta.url), "utf8"));
  try {
    if (!(await run(command, rules, request))) process.exitCode = 1;
  } catch (err) {
    console.error(err.message);
    process.exitCode = 1;
  }
}
