import path from "node:path";
import type { NextConfig } from "next";

const config: NextConfig = {
  output: "standalone", // small self-contained server for the Docker image
  outputFileTracingRoot: path.join(import.meta.dirname, "../.."), // include the monorepo's own packages
  serverExternalPackages: ["bullmq", "pg"],
};
export default config;
