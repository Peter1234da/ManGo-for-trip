import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { readExecutionProfile } from "./execution-profile.mjs";
import { startAgentWorker } from './agent-worker.mjs';

const [command, ...args] = process.argv.slice(2);
if (!["dev", "build"].includes(command)) throw new Error("Expected dev or build.");
// The offline shell must render the same snapshot as downloadable HTML.
await import("./sync-offline-view.mjs");
const managedLinux = readExecutionProfile() === "managed-linux";
if (command === 'dev') {
  const portIndex = args.indexOf('--port');
  const worker = await startAgentWorker(`http://127.0.0.1:${portIndex >= 0 ? args[portIndex + 1] : 5173}`);
  process.once('exit', () => { worker.abort(); });
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => {
    worker.abort();
    void Promise.resolve(worker.flyaiBridge?.close()).finally(() => process.exit(signal === 'SIGINT' ? 130 : 143));
  });
}

if (managedLinux && command === "build") {
  const result = spawnSync("bash", [
    fileURLToPath(new URL("./build-verified.sh", import.meta.url)), ...args,
  ], { stdio: "inherit" });
  if (result.error) throw result.error;
  process.exit(result.status ?? 1);
}

// Import in this process so the preview owner retains its PID and signals.
const cli = new URL(managedLinux
  ? "../node_modules/vite/bin/vite.js"
  : "../node_modules/vinext/dist/cli.js", import.meta.url);
process.argv = [process.execPath, fileURLToPath(cli), command,
  ...(!managedLinux && command === "dev" ? ["--port", "5173"] : []), ...args];
await import(cli.href);
