import * as Sentry from "@sentry/nextjs";

export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    await import("../sentry.server.config");
    purgeCatalogCacheAfterDeploy();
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
