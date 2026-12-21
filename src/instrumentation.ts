import * as Sentry from "@sentry/nextjs";

export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    await import("../sentry.server.config");
    purgeCatalogCacheAfterDeploy();
    logMemoryUsage();
  }

  if (process.env.NEXT_RUNTIME === "edge") {
    await import("../sentry.edge.config");
  }
}

export const onRequestError = Sentry.captureRequestError;

// Railway serves only the current build's /_next/static files, so Cloudflare-cached catalog HTML
// from the previous deploy may reference JS chunks that no longer exist. Purge it once the new
// server is up; the delay lets Railway switch traffic away from the old instance first.
function purgeCatalogCacheAfterDeploy() {
  if (process.env.NEXT_PUBLIC_APP_ENV !== "production" || process.env.NEXT_PHASE === "phase-production-build") return;

  setTimeout(async () => {
    try {
      const {purgeCdnTags} = await import("./app/lib/cdnPurge");
      await purgeCdnTags(["storefront-catalog-pages"]);
    } catch (error) {
      Sentry.captureException(error, {tags: {error_type: "deploy_cdn_purge_failed"}});
    }
  }, 60_000).unref();
}

// TEMPORARY: find out where memory grew after recent deploys. Remove after diagnosis.
function logMemoryUsage() {
  if (process.env.NEXT_PHASE === "phase-production-build") return;

  const toMb = (bytes: number) => Math.round(bytes / 1024 / 1024);
  const log = async () => {
    const {rss, heapTotal, heapUsed, external, arrayBuffers} = process.memoryUsage();
    console.log(`[memory] rss=${toMb(rss)} heapTotal=${toMb(heapTotal)} heapUsed=${toMb(heapUsed)} external=${toMb(external)} arrayBuffers=${toMb(arrayBuffers)} MB`);

    // Container-level memory (what Railway's graph shows): anon = processes, file = page cache, shmem = tmpfs files.
    try {
      const {readFile} = await import("node:fs/promises");
      const current = await readFile("/sys/fs/cgroup/memory.current", "utf8");
      const stat = await readFile("/sys/fs/cgroup/memory.stat", "utf8");
      const fields = Object.fromEntries(stat.trim().split("\n").map(line => line.split(" ")));
      const parts = ["anon", "file", "shmem", "active_file", "inactive_file", "kernel"]
        .map(key => `${key}=${toMb(Number(fields[key] ?? 0))}`);
      console.log(`[cgroup] current=${toMb(Number(current))} ${parts.join(" ")} MB`);
    } catch {
      // Not cgroup v2 (e.g. local dev) — skip.
    }
  };

  setTimeout(log, 10_000).unref();
  setInterval(log, 5 * 60_000).unref();
}
