import { execFileSync, spawn } from "node:child_process";
import { chmod, open } from "node:fs/promises";

function run(command: string, args: string[], env: NodeJS.ProcessEnv,
  stdio: ["ignore" | "inherit" | number, "inherit" | number, "inherit"], signal?: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const child = spawn(command, args, { env, stdio, signal });
    child.once("error", reject);
    child.once("close", (code, reason) => {
      if (code === 0) resolve();
      else reject(new Error("PostgreSQL archive command failed (" + (reason ?? code) + ")"));
    });
  });
}

function checkLocalContainer(container: string, url: URL) {
  const port = url.port || "5432";
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (!["127.0.0.1", "localhost", "::1"].includes(host)) {
    throw new Error("BOTBOT_PG_TOOLS_CONTAINER requires a local published PostgreSQL port");
  }
  const published = execFileSync("docker", ["port", container, "5432/tcp"], { encoding: "utf8" }).trim().split("\n");
  const allowed = host === "127.0.0.1" ? ["127.0.0.1", "0.0.0.0"]
    : host === "::1" ? ["[::1]", "[::]"] : ["127.0.0.1", "0.0.0.0", "[::1]", "[::]"];
  if (!published.some(address => allowed.some(candidate => address === candidate + ":" + port))) {
    throw new Error("BOTBOT_PG_TOOLS_CONTAINER does not publish the port in DATABASE_URL");
  }
}

export async function postgresArchive(command: "pg_dump" | "pg_restore", path: string,
  options?: { snapshot: string; signal: AbortSignal }) {
  if (!process.env.DATABASE_URL) throw new Error("Set DATABASE_URL");
  const url = new URL(process.env.DATABASE_URL);
  const dbName = decodeURIComponent(url.pathname.slice(1));
  const dumping = command === "pg_dump";
  if (dumping && !options?.snapshot) throw new Error("Backups require a PostgreSQL snapshot");
  const flags = dumping ? ["-Fc", "--no-owner", "--no-privileges", "--snapshot", options!.snapshot]
    : ["--no-owner", "--no-privileges", "--single-transaction", "--exit-on-error", "--dbname", dbName];
  const env = {
    ...process.env, PGHOST: url.hostname, PGPORT: url.port || "5432", PGDATABASE: dbName,
    PGUSER: decodeURIComponent(url.username), PGPASSWORD: decodeURIComponent(url.password),
    PGSSLMODE: url.searchParams.get("sslmode") ?? "prefer",
  };
  const container = process.env.BOTBOT_PG_TOOLS_CONTAINER;
  if (!container) {
    await run(command, [...flags, ...(dumping ? ["-f", path] : [path])], env,
      ["inherit", "inherit", "inherit"], options?.signal);
    if (dumping) await chmod(path, 0o600);
    return;
  }
  checkLocalContainer(container, url);
  const file = await open(path, dumping ? "wx" : "r", 0o600);
  try {
    const containerEnv = { ...env, PGHOST: "127.0.0.1", PGPORT: "5432", PGSSLMODE: "disable" };
    await run("docker", ["exec", "-i", ...["PGHOST", "PGPORT", "PGDATABASE", "PGUSER", "PGPASSWORD", "PGSSLMODE"]
      .flatMap(key => ["-e", key]), container, command, ...flags], containerEnv,
      dumping ? ["ignore", file.fd, "inherit"] : [file.fd, "inherit", "inherit"], options?.signal);
  } finally {
    await file.close();
  }
}
