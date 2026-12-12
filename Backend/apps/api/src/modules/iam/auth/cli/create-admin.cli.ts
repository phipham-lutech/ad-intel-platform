import { createInterface } from "node:readline";

import { Pool } from "pg";

import { createAdminUser, InvalidAdminInputError, MIN_ADMIN_PASSWORD_LENGTH } from "./admin-provisioner";
import { loadApiEnv } from "../../../../env";

const USAGE = `Usage: create-admin --email <email> --name <display name>
The password is read from the ADMIN_PASSWORD environment variable, or from the terminal / stdin when it is unset.
It is never accepted as a command line argument.`;

function parseArgs(argv: string[]): { email?: string; name?: string } {
  const result: { email?: string; name?: string } = {};
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    const value = argv[index + 1];
    if (flag === "--email" && value !== undefined) result.email = value;
    else if (flag === "--name" && value !== undefined) result.name = value;
    else continue;
    index += 1;
  }
  return result;
}

function promptPassword(): Promise<string> {
  return new Promise((resolve) => {
    const interactive = process.stdin.isTTY;
    const output = interactive ? process.stderr : undefined;
    const rl = createInterface({ input: process.stdin, ...(output ? { output, terminal: true } : {}) });
    if (interactive) process.stderr.write("Password: ");
    const mute = rl as unknown as { _writeToOutput: (text: string) => void };
    if (interactive) mute._writeToOutput = () => undefined;
    rl.once("line", (line) => {
      if (interactive) process.stderr.write("\n");
      resolve(line);
      rl.close();
    });
    rl.once("close", () => {
      resolve("");
    });
  });
}

async function run(): Promise<number> {
  const args = parseArgs(process.argv.slice(2));
  if (!args.email || !args.name) {
    console.error(USAGE);
    return 2;
  }
  const env = loadApiEnv();
  if (!env.DATABASE_URL) {
    console.error("DATABASE_URL is required");
    return 2;
  }
  const password = process.env.ADMIN_PASSWORD ?? (await promptPassword());
  const pool = new Pool({ connectionString: env.DATABASE_URL });
  try {
    const result = await createAdminUser(pool, { email: args.email, displayName: args.name, password });
    if (result.status === "exists") {
      console.error(`A user with email ${args.email.toLowerCase()} already exists; nothing changed`);
      return 1;
    }
    console.log(`Created admin ${args.email.toLowerCase()} (${result.userId})`);
    return 0;
  } catch (error) {
    if (error instanceof InvalidAdminInputError) {
      const hint = error.field === "password" ? ` (at least ${String(MIN_ADMIN_PASSWORD_LENGTH)} characters)` : "";
      console.error(`Invalid ${error.field}${hint}`);
      return 2;
    }
    throw error;
  } finally {
    await pool.end();
  }
}

run().then(
  (code) => {
    process.exitCode = code;
  },
  (error: unknown) => {
    console.error(error instanceof Error ? error.message : "create-admin failed");
    process.exitCode = 1;
  },
);
