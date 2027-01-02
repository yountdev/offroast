import { bindings, defineConfig, exports, triggers } from "cf/config";

const text = (value: string) => bindings.text(value);

export default defineConfig({
  accountId: "02fc051406d93ebe7589c02d71b524db",
  worker: {
    name: "offroast-backup",
    compatibilityDate: "2026-12-01",
    compatibilityFlags: ["nodejs_als"],
    entrypoint: "./index.ts",
    workersDev: false,
    previewUrls: false,
    observability: {
      enabled: true,
      redactQueryString: true,
    },
    // Workflow schedules need Workers Paid, so a Cron Trigger starts it.
    triggers: [
      triggers.scheduled({
        schedule: "30 7 * * *",
      }),
      triggers.scheduled({
        schedule: "15 * * * *",
      }),
    ],
    env: {
      ACCOUNT_ID: text("02fc051406d93ebe7589c02d71b524db"),
      DATABASE_ID: text("d4af1d30-737e-4cf4-a1a3-01da4fb19bf8"),
      OWNER_EMAIL: text("owner@example.com"),
      MAIL_FROM: text("coffee@example.com"),
      ORIGIN: text("https://coffee.example.com"),
      MAINTENANCE: text("0"),
      // "1" copies the backups to Backblaze once a month. Set it in ../../cloudflare.config.ts too. See "Backups" in the README.
      OFFSITE: text("1"),
      OFFSITE_RECIPIENT: text(
        "age1pq1se5rd0hjg3xksxruq7gwavftgefta578dd7gwzkagyh4x4yc6ej3grncx299yf9ew5jevf2ptesh82fcv8p9kn0lpds2y37y4l3ffyugxdq8x5ccyvqy5ua8m6tssxfsw3f3pdytu3dls7y99vycqmgxhdjytgdd03cdl94c28ncayl6rve0jjgaezkmv99hjj9z2xuuhqstnpmwv9qvwk58fjrsa9ds897gkude2vnka7qmmhf9tt8t8kh5jn7dsf3t29ethftj7fgxrdezf09mszh85ft22c94sh7unqrqnwrgz93ukfnyh3jzvkkeky0wk4e8p2wgfwalhm2xklee9qkqnp3puxuv3fkg43f8f3ljkk2c2506tygkxqpad6d5nxctf2flyqkfze8y9wulah387rr809dq4062fvf9wxjncws2jelx5pkdjpzscpr2guy4m3krlnl2crr9j7ccpsuyu4dyz5kz6e6vjj6ees2rlwf8m8rv7cmnnx6ecxxq8ythu2tqzp45dh52ja3vr5742p37yf0cygn3266xjln6k570j4ul4tqgasfr0vzy5xwu3myu2x8ykux39kgzwmff6thtken7wl2n4yzkljc5c99ehjeuphjwrd0e2fldnmxw8zgfmqnvshj5vhgmmd03masa4jcme43f3s4upjcs745hqvuu0g79zn9h3jemzsg5j6ll32fpel3g9us4w0assq9ztypvs5ymswexwn8pg9kh9rk84dw9mkwg3f434dmkf2cj8se5hw2kwygdmprudyyu8zqz4j3ay72s4l9p7tt4cz5yvnlk4gsjs35eu5eqh5kz6jzkdn3nvggclzts84jjs0n8kappfzc7gk4eg0z3atqv94rkvd3mtjk3z5kqypgjqp4t08qm82n90jc8f8kx76m3kcxwskzq634kc98r8pv5sf655g5sqjthj3ann8zyykqtz2p5yfyjtk54q07yglr359n5tqrvx73mw0csc53rkpsuz99fwfyh3ya8wk3cw76cdm46rgslrg7mz7mprpduyth5snvp5as8wzauhcuxqnrsrzm39saush4tty0un9ccwjj3zlmjnr07z4l0eqpru2mkzxwzvehvd7kzv2mytnqzd7kgkktfc7hmvtzmprarew9q0jvewdwq5yzkqmquj3rgnshxxj38v39zx7gmg5f6fpw9g234pdfqlakq8zjpr2tke85c4ftxcym89vyhcvyce5h22r0s99wmg9ykss29ex0y5uc5h3lcjzqjtu4nax224gyknqjeyaf52pelq5jk3zmn9nzk90aqfppd49emteg74xsyd4gj5pzw2vcs7ppce6fwmjthzqkjn8ufca954xjhcvp7a3qh0tdhvnh95kcyzvn5yjf2x5j8ntwxtzgwwz8v7c5r42z03lc3f3cev2euxjkhhg3xap4ntmrv9rnqek0zdrdedppz3usr2f48ekfjvg4aye0cvzpy4zduz9preu994v9409cjj385szp7wp4pa08phv02gtrk327gncwdkw6g8rz4yzt5gh9hw42ynxtaz7am7c5zvkle3ymfceee9gm8f4mgdyjj4xypxasus7uer6myha7g5gdr028q3jyygc3vr8zcvld5flg400wysh57ztzznyz2ulygk5cm2tklg83j7lz33p9jrmfx8ptg82rz90wg4yvhj44z86489fauwzjc5edkwwzglnqwuypvxdppjuxvhjah54jyn6qf9rpmrah42k9w9wvjq4as7k55f5pev525tul3g3wl89zug62927ccx0xgeml7q3ajg0pdekyar37zsu0svtxtp0s0stpx3g3cq33l8j0ajvr64xae0de7f5lcj08hazc2lh5fjgvtx0gfa8cat9z5ppx60f9dh4e3ny287tsd2cuw4e9w",
      ),
      B2_BUCKET_ID: text("9877499bc93aae5fa221041a"),
      B2_UPLOAD_KEY_ID: text("005879b9aef214a0000000002"),
      DB: bindings.d1({
        name: "offroast",
        id: "d4af1d30-737e-4cf4-a1a3-01da4fb19bf8",
      }),
      // Bucket lifecycle rules: expire daily/ after 35 days, monthly/ after 85 days, and temporary offsite-manifests/ after 7 days.
      DUMPS: bindings.r2({
        name: "offroast-dumps",
      }),
      // Only read, for the off-site copy.
      PHOTOS: bindings.r2({
        name: "offroast-backups",
      }),
      EMAIL: bindings.sendEmail({
        destinationAddress: "owner@example.com",
      }),
      BACKUP: bindings.workflow({
        name: "offroast-backup",
        worker: "offroast-backup",
        exportName: "BackupWorkflow",
      }),
    },
    exports: {
      BackupWorkflow: exports.workflow({
        name: "offroast-backup",
      }),
    },
  },
});
