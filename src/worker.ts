import { handle } from "@astrojs/cloudflare/handler";
import { writeBackup } from "./lib/backup";

export default {
  fetch: handle,
  async scheduled(controller, env, ctx) {
    ctx.waitUntil(
      writeBackup(env.DB, env.BACKUPS, new Date(controller.scheduledTime)).then((key) => console.log(`Backup written: ${key}`)),
    );
  },
} satisfies ExportedHandler<Env>;
