const ASSETS_PREFIX = "/_astro/";
const ASSET_URL = /^\/_astro\/[\w.-]+\.js$/;
const GRAPH_PATH = "/module-graph.json";

export type ModuleGraph = Record<string, string[]>;

/** Every chunk a module statically imports, directly or not, as `/_astro/` URLs. */
export function moduleClosure(graph: ModuleGraph, url: string): string[] {
  if (!url.startsWith(ASSETS_PREFIX)) return [];
  const seen = new Set<string>();
  const queue = [...(graph[url.slice(ASSETS_PREFIX.length)] ?? [])];
  for (let i = 0; i < queue.length; i++) {
    const file = queue[i];
    if (seen.has(file)) continue;
    seen.add(file);
    queue.push(...(graph[file] ?? []));
  }
  return [...seen].map((file) => ASSETS_PREFIX + file);
}

/** `<link rel="modulepreload">` tags for modules this page hasn't preloaded yet. A `<script>` already loads itself, so it passes `self: false`. */
export function preloadTags(
  graph: ModuleGraph,
  urls: (string | null)[],
  seen: Set<string>,
  { self = true } = {},
): string {
  let html = "";
  for (const url of urls) {
    if (!url || !ASSET_URL.test(url)) continue;
    for (const dep of self ? [url, ...moduleClosure(graph, url)] : moduleClosure(graph, url)) {
      if (seen.has(dep)) continue;
      seen.add(dep);
      html += `<link rel="modulepreload" href="${dep}" fetchpriority="low">`;
    }
  }
  return html;
}

let cachedGraph: ModuleGraph | undefined;

async function loadGraph(assets: Fetcher, origin: string): Promise<ModuleGraph> {
  if (cachedGraph) return cachedGraph;
  try {
    const res = await assets.fetch(new URL(GRAPH_PATH, origin));
    if (!res.ok) {
      await res.body?.cancel();
      return {};
    }
    cachedGraph = (await res.json()) as ModuleGraph;
    return cachedGraph;
  } catch {
    return {};
  }
}

/**
 * Astro loads island and page scripts one import level at a time.
 * Preloading each module's whole graph as the HTML streams lets the browser fetch it in one round.
 */
export async function withModulePreloads(response: Response, assets: Fetcher, origin: string): Promise<Response> {
  if (!response.headers.get("Content-Type")?.startsWith("text/html")) return response;
  const graph = await loadGraph(assets, origin);
  if (!Object.keys(graph).length) return response;
  const seen = new Set<string>();
  return new HTMLRewriter()
    .on('script[type="module"][src]', {
      element(el) {
        const src = el.getAttribute("src");
        if (src) seen.add(src);
        const tags = preloadTags(graph, [src], seen, { self: false });
        if (tags) el.after(tags, { html: true });
      },
    })
    .on('astro-island[client="load"], astro-island[client="only"]', {
      element(el) {
        const tags = preloadTags(graph, [el.getAttribute("renderer-url"), el.getAttribute("component-url")], seen);
        if (tags) el.before(tags, { html: true });
      },
    })
    .transform(response);
}
