// This file configures the initialization of Sentry on the server.
// The config you add here will be used whenever the server handles a request.
// https://docs.sentry.io/platforms/javascript/guides/nextjs/

import * as Sentry from "@sentry/nextjs";

Sentry.init({
  dsn: "https://a516dac973db83bae8b42d8fe0510ddf@o4505884618391552.ingest.us.sentry.io/4511695115386880",

  enabled: process.env.NEXT_PUBLIC_APP_ENV === "production",

  // Telegram puts the bot token in the request URL; keep it out of HTTP breadcrumbs.
  beforeBreadcrumb(breadcrumb) {
    if (typeof breadcrumb.data?.url === "string") {
      breadcrumb.data.url = breadcrumb.data.url.replace(/\/bot[^/]+\//, "/bot[redacted]/");
    }
    return breadcrumb;
  },

  dataCollection: {
    // To disable sending user data and HTTP bodies, uncomment the lines below. For more info visit:
    // https://docs.sentry.io/platforms/javascript/guides/nextjs/configuration/options/#dataCollection
    // userInfo: false,
    // httpBodies: [],
  },
});
