import react from "@astrojs/react";
import sitemap from "@astrojs/sitemap";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "astro/config";
import { isIndexedPath } from "./src/blog/indexability.ts";
import { buildChecks } from "./src/build-checks.ts";
import { LOCALE_HREFLANG } from "./src/i18n/locales.ts";
import { sitemapEntry } from "./src/sitemap.ts";
import { resolveWwwPort } from "./www-port.mjs";

const wwwPort = resolveWwwPort();

export default defineConfig({
  site: process.env.PUBLIC_SITE_URL || "https://krypton.example.invalid",
  output: "static",
  i18n: {
    defaultLocale: "en",
    locales: ["en", "de", "ko", "zh", "ja"],
    routing: {
      prefixDefaultLocale: false,
    },
  },
  integrations: [
    buildChecks(),
    react(),
    sitemap({
      filter: (page) => isIndexedPath(new URL(page).pathname),
      serialize: sitemapEntry,
      i18n: {
        defaultLocale: "en",
        locales: LOCALE_HREFLANG,
      },
    }),
  ],
  vite: {
    plugins: [tailwindcss()],
  },
  server: {
    host: "127.0.0.1",
    port: wwwPort,
    strictPort: true,
  },
  preview: {
    host: "0.0.0.0",
    port: wwwPort,
  },
});
