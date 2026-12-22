import { fileURLToPath } from "node:url";

/** Returns the exit code. No command is built yet. */
export function run(args: string[], print: (line: string) => void): number {
  const command = args[0] ?? "(no command)";
  print(`${command}: not built yet`);
  return 1;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exitCode = run(process.argv.slice(2), console.error);
}
