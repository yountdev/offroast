import type { APIRoute } from "astro";
import { env } from "cloudflare:workers";
import { handleApi } from "../../../lib/api/v1";
import { dataContext } from "../../../lib/data-context";

const data = dataContext(env);

export const ALL: APIRoute = ({ request }) => handleApi(request, env, data);
