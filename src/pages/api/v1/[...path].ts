import type { APIRoute } from "astro";
import { env, waitUntil } from "cloudflare:workers";
import { handleApi } from "../../../lib/api/v1";
import { dataContext } from "../../../lib/data-context";

const dataFor = (userId: number) => dataContext(env, userId);

export const ALL: APIRoute = ({ request }) => handleApi(request, env, dataFor, waitUntil);
