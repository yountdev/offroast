export const AASA_PATH = "/.well-known/apple-app-site-association";

/**
 * Lets the iOS app use this domain's passkeys (webcredentials). APPLE_APP_IDS lists "TEAMID.bundle.id"
 * entries, comma-separated; without it there is no file.
 */
export function appleAppSiteAssociation(appIds: string | undefined): Response {
  const apps = (appIds ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter((s) => /^[A-Z0-9]{10}\.[A-Za-z0-9.-]+$/.test(s));
  if (!apps.length) return new Response("Not found", { status: 404 });
  return Response.json(
    { webcredentials: { apps } },
    { headers: { "Cache-Control": "public, max-age=3600" } },
  );
}
