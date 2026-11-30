import { withSentryConfig } from "@sentry/nextjs";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
    allowedDevOrigins: ['suspense-unvocal-tripping.ngrok-free.dev'],
    // Resolve metadata before streaming so canonical links are in the initial <head>.
    htmlLimitedBots: /.*/,
    async headers() {
        const assetHeaders = ["/favicon.ico", "/header-logo-small.webp"].map(source => ({
            source,
            headers: [{key: "Cache-Control", value: "public, max-age=604800"}],
        }));
        const catalogCache = {
            source: "/catalog/:category/:productId?",
            headers: [
                {key: "Vercel-CDN-Cache-Control", value: "public, s-maxage=172800"},
            ],
            missing: [
                {type: "header" as const, key: "next-action"},
                {type: "cookie" as const, key: "__prerender_bypass"},
            ],
        };
        return [
            ...assetHeaders,
            {
                source: catalogCache.source,
                headers: [{key: "Vercel-Cache-Tag", value: "storefront-catalog-pages"}],
            },
            {
                source: "/catalog/:category",
                headers: [{key: "Vercel-Cache-Tag", value: "storefront-catalog-pages,storefront-category-:category"}],
            },
            {
                source: "/catalog/:category/:id(\\d+)-:slug([^/]+)",
                headers: [{key: "Vercel-Cache-Tag", value: "storefront-catalog-pages,storefront-product-:id"}],
            },
            {
                ...catalogCache,
                has: [{type: "header", key: "accept", value: ".*text/html.*"}],
                missing: [...catalogCache.missing, {type: "header", key: "rsc"}],
            },
            {
                ...catalogCache,
                // Next includes the router-state hash in navigation URLs.
                has: [
                    {type: "header", key: "rsc", value: "1"},
                    {type: "query", key: "_rsc", value: ".+"},
                ],
            },
        ];
    },
    images: {
        loader: "custom",
        loaderFile: "./src/app/utils/cloudinaryImageLoader.ts",
        qualities: [25, 50, 75, 100],
    },
};

export default withSentryConfig(nextConfig, {
    // For all available options, see:
    // https://www.npmjs.com/package/@sentry/webpack-plugin#options

    org: "a16a05b3",

    project: "blackberryshop",

    // Only print logs for uploading source maps in CI
    silent: !process.env.CI,

    // For all available options, see:
    // https://docs.sentry.io/platforms/javascript/guides/nextjs/manual-setup/

    // Upload a larger set of source maps for prettier stack traces (increases build time)
    widenClientFileUpload: true,

    // Uncomment to route browser requests to Sentry through a Next.js rewrite to circumvent ad-blockers.
    // This can increase your server load as well as your hosting bill.
    // Note: Check that the configured route will not match with your Next.js middleware, otherwise reporting of client-
    // side errors will fail.
    // tunnelRoute: "/monitoring",

    webpack: {
        // Enables automatic instrumentation of Vercel Cron Monitors. (Does not yet work with App Router route handlers.)
        // See the following for more information:
        // https://docs.sentry.io/product/crons/
        // https://vercel.com/docs/cron-jobs
        automaticVercelMonitors: true,

        // Tree-shaking options for reducing bundle size
        treeshake: {
            // Automatically tree-shake Sentry logger statements to reduce bundle size
            removeDebugLogging: true,
        },
    },
});
