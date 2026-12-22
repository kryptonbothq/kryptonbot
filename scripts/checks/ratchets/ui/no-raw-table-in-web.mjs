// Modified for the Krypton fork, November 2026: application identity and runtime namespace.
export const message =
  "Do not use a raw <table> element in the web app. Use Table, TableHeader, TableBody, TableRow, TableHead, and TableCell from @krypton/ui-web.";

export const include = ["apps/web/src/**/*.{ts,tsx}"];

export const exclude = ["**/*.{test,spec}.*"];

export const pattern = /<table[\s>/]/g;
