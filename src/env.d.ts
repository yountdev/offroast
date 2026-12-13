/// <reference types="astro/client" />

declare namespace App {
  interface Locals {
    session: import("./lib/auth/sessions").Session | null;
  }
}

declare module "*?inline-script" {
  const code: string;
  export default code;
}
