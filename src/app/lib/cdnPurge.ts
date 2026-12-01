import axios from "axios";

// Purges Cloudflare edge cache for pages marked with these `Cache-Tag` values (see next.config.ts).
export async function purgeCdnTags(tags: string[]) {
    const zoneId = process.env.CLOUDFLARE_ZONE_ID;
    const token = process.env.CLOUDFLARE_API_TOKEN;
    // Local development has no CDN in front of it.
    if (!zoneId || !token || !tags.length) return;

    await axios.post(
        `https://api.cloudflare.com/client/v4/zones/${zoneId}/purge_cache`,
        {tags},
        {headers: {Authorization: `Bearer ${token}`}, timeout: 10_000},
    );
}
