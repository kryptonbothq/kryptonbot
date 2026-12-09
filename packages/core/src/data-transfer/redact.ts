/** What an archive holds in place of a value that looked like a secret. */
export const REDACTED_VALUE = "REDACTED";

const SECRET_NAME =
  /(token|secret|password|passwd|api[-_]?key|access[-_]?key|private[-_]?key|auth|credential|bearer)/i;
const SECRET_FLAG = new RegExp(`^--?[\\w-]*${SECRET_NAME.source}[\\w-]*$`, "i");
const KNOWN_SECRET = /^(?:sk-|ghp_|gho_|ghs_|github_pat_|glpat-|xox[abpr]-|AKIA|eyJ)/;
// Long opaque runs (keys, signed path segments). Paths and words have separators or are short.
const OPAQUE = /^[A-Za-z0-9_-]{32,}$/;

function looksSecret(value: string): boolean {
  return KNOWN_SECRET.test(value) || (OPAQUE.test(value) && /\d/.test(value));
}

/** Drops credentials, the query and the fragment, and opaque path segments from a URL. */
export function redactUrl(value: string | null): string | null {
  if (!value) return value;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return value.split(/[?#]/)[0] ?? "";
  }
  url.username = "";
  url.password = "";
  url.search = "";
  url.hash = "";
  url.pathname = url.pathname
    .split("/")
    .map((segment) => (looksSecret(segment) ? REDACTED_VALUE : segment))
    .join("/");
  return url.toString();
}

/**
 * Command-line arguments without secret values: the value after `--token`-style flags,
 * `NAME=value` pairs with a secret-looking name, URLs' query strings and bare key-shaped values.
 */
export function redactArgs(args: readonly string[]): string[] {
  return args.map((arg, index) => {
    const previous = args[index - 1];
    if (previous && SECRET_FLAG.test(previous)) return REDACTED_VALUE;
    const eq = arg.indexOf("=");
    if (eq > 0 && SECRET_NAME.test(arg.slice(0, eq)))
      return `${arg.slice(0, eq)}=${REDACTED_VALUE}`;
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(arg)) return redactUrl(arg) ?? arg;
    return looksSecret(arg) ? REDACTED_VALUE : arg;
  });
}
