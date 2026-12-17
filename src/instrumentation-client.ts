// This file configures the initialization of Sentry on the client.
// The added config here will be used whenever a users loads a page in their browser.
// https://docs.sentry.io/platforms/javascript/guides/nextjs/

import * as Sentry from "@sentry/nextjs";
import "@/app/lib/patchDomForTranslate";

Sentry.init({
  // A DSN is public by design. Keep the env override, but do not silently
  // disable all browser reporting when it is missing from the deployment.
  dsn: process.env.NEXT_PUBLIC_SENTRY_DSN,

  enabled: process.env.NEXT_PUBLIC_APP_ENV === "production",

  beforeSend(event, hint) {
    const error = hint.originalException;

    if (
        error instanceof Error &&
        (
            error.message.includes("window.webkit.messageHandlers") ||
            error.message.includes("Java object is gone")
        )
    ) {
      return null;
    }

    // iOS Chrome's injected translator recurses on translated pages. Its frames are reported
    // under the page URL (e.g. app:///catalog/...:236), while our bundles live in /_next/.
    const frames = event.exception?.values?.flatMap(value => value.stacktrace?.frames ?? []) ?? [];
    const isForeignStackOverflow =
        error instanceof RangeError &&
        frames.length > 0 &&
        !frames.some(frame => frame.filename?.includes("/_next/"));

    if (isForeignStackOverflow) {
      return null;
    }

    return event;
  },

  dataCollection: {
    // To disable sending user data and HTTP bodies, uncomment the lines below. For more info visit:
    // https://docs.sentry.io/platforms/javascript/guides/nextjs/configuration/options/#dataCollection
    // userInfo: false,
    // httpBodies: [],
  },
});

export const onRouterTransitionStart = Sentry.captureRouterTransitionStart;
