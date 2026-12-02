import {NextResponse} from "next/server";
import {
    INSTAGRAM_ROUTE_PARAMETER,
    INSTAGRAM_ROUTE_SOURCE,
    TRAFFIC_SOURCE_COOKIE,
    TRAFFIC_SOURCE_MAX_AGE,
} from "@/app/lib/analytics/trafficSource";
import {SITE_URL} from "@/app/lib/seo";

export function GET(request: Request): NextResponse {
    // Behind a proxy request.url has the internal server origin (localhost:8080), so take only the query from it.
    const destination = new URL("/", SITE_URL);
    destination.search = new URL(request.url).search;
    // Keep the marker in the URL too, for browsers that block cookies.
    destination.searchParams.set(INSTAGRAM_ROUTE_PARAMETER, "instagram");
    const response = NextResponse.redirect(destination);

    response.cookies.set({
        name: TRAFFIC_SOURCE_COOKIE,
        value: INSTAGRAM_ROUTE_SOURCE,
        httpOnly: false,
        maxAge: TRAFFIC_SOURCE_MAX_AGE,
        path: "/",
        sameSite: "lax",
        secure: process.env.NODE_ENV === "production",
    });

    return response;
}
