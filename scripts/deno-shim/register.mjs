// Installs the two shims before any test file loads: the import hook, and the Deno global.
import { register } from "node:module";
register("./hooks.mjs", import.meta.url);
await import("./deno.ts").then((module) => module.installDenoGlobal());
