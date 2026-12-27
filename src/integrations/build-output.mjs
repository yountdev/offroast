/** Where the Cloudflare Vite plugin writes the Worker. Astro's `build.client` and `build.server` still point at dist/. */
export const BUILD_OUTPUT = ".cloudflare/output/v1/workers/default";
export const CLIENT_DIR = `${BUILD_OUTPUT}/assets`;
export const SERVER_DIR = `${BUILD_OUTPUT}/bundle`;
