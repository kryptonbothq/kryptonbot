// Modified for the Krypton fork, October 2026: application identity and runtime namespace.
export const BLOG_AUTHOR = "CloudWish";

export const BLOG_AUTHOR_PERSON = {
  "@type": "Organization",
  name: BLOG_AUTHOR,
  url: "https://cloudwish.com",
};

export function formatPostDate(value: Date): string {
  return new Intl.DateTimeFormat("en-US", {
    month: "long",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  }).format(value);
}

export function isoDate(value: Date): string {
  return value.toISOString().slice(0, 10);
}

/** What a post's head says about it: og:type article, its dates and its author's profile URL. */
export type ArticleMeta = { published: Date; modified: Date; authorUrl: string };
