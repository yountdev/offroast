import type { APIRoute } from "astro";
import { HELP_GROUPS } from "../../components/help/topics";

export const prerender = true;

export const GET: APIRoute = () => Response.json({ groups: HELP_GROUPS });
