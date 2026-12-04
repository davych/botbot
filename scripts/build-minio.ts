import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { createReadStream } from "node:fs";
import { copyFile, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const release = "RELEASE.2025-09-07T16-13-09Z";
const version = "2025-09-07T16:13:09Z";
const go = "1.24.12";
const baseImage = "alpine:3.20@sha256:d9e853e87e55526f6b2917df91a2115c36dd7c696a35be12163d44e6e2a4b6bc";
const image = "botbot-minio:" + release;
if (process.platform !== "linux" || process.arch !== "x64") throw new Error("The source build command requires Linux x86-64");
const directory = await mkdtemp(join(tmpdir(), "botbot-minio-"));
const run = (exe: string, args: string[], options?: { cwd?: string; env?: NodeJS.ProcessEnv }) =>
  execFileSync(exe, args, { ...options, stdio: "inherit" });

async function archive(file: string, url: string, expected: string) {
  const path = join(directory, file);
  run("curl", ["--fail", "--location", "--retry", "3", "--silent", "--show-error", "--max-time", "180", "-o", path, url]);
  const digest = createHash("sha256");
  for await (const chunk of createReadStream(path)) digest.update(chunk);
  if (digest.digest("hex") !== expected) throw new Error("Checksum mismatch for " + file);
  run("tar", ["-xzf", path, "-C", directory]);
}

try {
  await archive("source.tar.gz", "https://codeload.github.com/minio/minio/tar.gz/refs/tags/" + release, "c9598dcce3440977e79f787f2ba0e7e4d92c8d556bd51e7cef3785bafd6635f3");
  await archive("go.tar.gz", "https://go.dev/dl/go" + go + ".linux-amd64.tar.gz", "bddf8e653c82429aea7aec2520774e79925d4bb929fe20e67ecc00dd5af44c50");
  const binary = join(directory, "minio-static");
  run(join(directory, "go/bin/go"), ["build", "-modcacherw", "-tags", "kqueue", "-trimpath", "-ldflags",
    "-s -w -X github.com/minio/minio/cmd.Version=" + version + " -X github.com/minio/minio/cmd.ReleaseTag=" + release,
    "-o", binary, "."], {
    cwd: join(directory, "minio-" + release),
    env: { ...process.env, CGO_ENABLED: "0", GOCACHE: join(directory, "cache"), GOMODCACHE: join(directory, "modules") },
  });
  const context = join(directory, "image");
  await mkdir(context);
  await copyFile(binary, join(context, "minio"));
  await copyFile(join(directory, "minio-" + release, "LICENSE"), join(context, "LICENSE"));
  await writeFile(join(context, "Dockerfile"), [
    "FROM " + baseImage, "COPY minio /usr/local/bin/minio", "COPY LICENSE /usr/share/licenses/minio/LICENSE",
    'ENTRYPOINT ["/usr/local/bin/minio"]', "",
  ].join("\n"));
  run("docker", ["build", "--pull=false", "--tag", image, context]);
  console.info("Local image ready:", image);
} finally {
  await rm(directory, { recursive: true, force: true });
}
