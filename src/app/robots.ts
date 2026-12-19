import type { MetadataRoute } from "next";
import {SITE_URL} from "@/app/lib/seo";

export default function robots(): MetadataRoute.Robots {
    return {
        rules: [
            {
                userAgent: "*",
                allow: "/",
                disallow: [
                    "/api/",
                    "/successfulPayment",
                ],
            },
            {
                userAgent: [
                    // AI crawlers
                    "GPTBot",
                    "ClaudeBot",
                    "CCBot",
                    "Bytespider",
                    "Meta-ExternalAgent",
                    "FacebookBot",
                    "Amazonbot",
                    "GoogleOther",
                    "GoogleOther-Image",
                    "GoogleOther-Video",
                    "Google-Extended",
                    "Applebot-Extended",

                    // SEO crawlers
                    "AhrefsBot",
                    "SemrushBot",
                ],
                disallow: "/",
            },
        ],
        sitemap: `${SITE_URL}/sitemap.xml`,
        host: SITE_URL,
    };
}