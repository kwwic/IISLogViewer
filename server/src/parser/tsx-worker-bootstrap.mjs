// Dev-only worker bootstrap. tsx's loader hooks injected via `--import` do not
// reliably apply to a worker thread's nested module resolution, so we register
// the tsx ESM loader *inside* the worker thread, then dynamically import the
// TypeScript worker entry. In production the compiled `.js` worker is launched
// directly and this file is unused.
import { register } from "tsx/esm/api";

register();
await import(new URL("./parse-worker.ts", import.meta.url).href);
