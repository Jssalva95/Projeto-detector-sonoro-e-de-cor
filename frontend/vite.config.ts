import { defineConfig, loadEnv } from "vite";
import { readPublicConfig, readSocketConfig, readRefreshInterval } from "./src/config";

export default defineConfig(({ mode }) => {
  // Unit tests supply isolated settings; dev/build require explicit public URLs.
  if (mode !== "test") {
    const env = loadEnv(mode, process.cwd(), "VITE_");
    readPublicConfig(env); readSocketConfig(env); readRefreshInterval(env);
  }
  return {};
});
