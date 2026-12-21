import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FRONTEND_DIR = path.resolve(__dirname, "..");
const OPENAPI_PATH = path.resolve(FRONTEND_DIR, "../backend/openapi.json");
const OUT_FILE = path.resolve(FRONTEND_DIR, "src/api/generated/schema.d.ts");
const CHECK_MODE = process.argv.includes("--check");

function normalizeEol(text) {
  return text.replace(/\r\n/g, "\n");
}

function generate() {
  const cli = path.resolve(
    FRONTEND_DIR,
    "node_modules/openapi-typescript/bin/cli.js",
  );
  if (!fs.existsSync(OPENAPI_PATH)) {
    throw new Error(`OpenAPI spec not found at ${OPENAPI_PATH}`);
  }
  const output = execFileSync(process.execPath, [cli, OPENAPI_PATH], {
    cwd: FRONTEND_DIR,
    encoding: "utf-8",
    maxBuffer: 20 * 1024 * 1024,
  });
  return normalizeEol(output);
}

const generated = generate();

if (CHECK_MODE) {
  if (!fs.existsSync(OUT_FILE)) {
    console.error(
      `[api:check] Missing generated file: ${path.relative(FRONTEND_DIR, OUT_FILE)}. Run "pnpm api:generate".`,
    );
    process.exit(1);
  }
  const existing = normalizeEol(fs.readFileSync(OUT_FILE, "utf-8"));
  if (existing !== generated) {
    console.error(
      `[api:check] Generated API types are out of date with backend/openapi.json. Run "pnpm api:generate".`,
    );
    process.exit(1);
  }
  console.log("[api:check] Generated API types match backend/openapi.json.");
} else {
  fs.mkdirSync(path.dirname(OUT_FILE), { recursive: true });
  fs.writeFileSync(OUT_FILE, generated, "utf-8");
  console.log(
    `[api:generate] Wrote ${path.relative(FRONTEND_DIR, OUT_FILE)} (${generated.length} bytes).`,
  );
}
