// Build step: stamp the shared site header and footer (partials/) into every static
// page between <!-- psu:header --> … <!-- /psu:header --> and the footer markers.
// Pages are committed fully rendered, so the site also works without a build;
// `--check` fails when any page is out of date (run by the tests).
//
// Partial tokens (href is a site path, label is plain text):
//   {{nav:HREF:LABEL}}     nav item, only if the target page exists
//   {{nav-in:HREF:LABEL}}  same, shown only to signed-in visitors (nav.js)
//   {{link:HREF:LABEL}}    nav link, always rendered
//   {{foot:HREF:LABEL}}    footer list item, only if the target page exists
//   {{year}}               build year
// The current page's own link gets `active` + aria-current="page".
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const publicDir = join(root, "public");

export function pagePath(file) {
  // public/accounts/login/index.html → /accounts/login/
  const rel = relative(publicDir, file).split(sep).join("/");
  return `/${rel.replace(/index\.html$/, "")}`;
}

const escape = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export function renderPartial(partial, current, pageExists, year) {
  const isActive = (href) => (href === "/" ? current === "/" : current.startsWith(href));
  const link = (href, label) =>
    `<a class="nav-link${isActive(href) ? " active" : ""}" href="${href}"${isActive(href) ? ' aria-current="page"' : ""}>${escape(label)}</a>`;
  return partial
    .replace(/\{\{year\}\}/g, String(year))
    .replace(/\{\{(nav|nav-in|link|foot):([^:}]+):([^}]+)\}\}/g, (_, kind, href, label) => {
      if (kind === "link") return link(href, label);
      if (!pageExists(href)) return "";
      if (kind === "foot") return `<li><a href="${href}">${escape(label)}</a></li>`;
      const auth = kind === "nav-in" ? ' data-auth="in" hidden' : "";
      return `<li class="nav-item"${auth}>${link(href, label)}</li>`;
    })
    .replace(/^[ \t]*\n/gm, ""); // drop lines emptied by absent pages
}

export function renderPage(html, current, partials, pageExists, year) {
  let out = html;
  for (const name of ["header", "footer"]) {
    const re = new RegExp(`(<!-- psu:${name} -->\\n)[\\s\\S]*?(\\n?[ \\t]*<!-- /psu:${name} -->)`);
    if (!re.test(out)) throw new Error(`${current}: missing <!-- psu:${name} --> markers`);
    let body = renderPartial(partials[name], current, pageExists, year).replace(/\n$/, "");
    if (current === "/") {
      if (name === "header") {
        // The homepage has one primary free-AAI action; account creation stays ordinary navigation.
        body = body.replace('class="btn btn-gold btn-sm ms-xl-1"', 'class="nav-link"');
        body = body.replace('<li class="nav-item"><a class="nav-link" href="/courses/">', '<li class="nav-item"><a class="nav-link" href="/courses/aai-junior-executive/model-question-sets/">Free AAI Finance</a></li>\n                        <li class="nav-item"><a class="nav-link" href="/courses/">');
        body = body.replace(/^[ \t]*<li class="nav-item"><a class="nav-link" href="\/(?:mock-tests|library)\/">.*<\/li>\n/gm, "");
      } else {
        body = body.replace('Courses, chapter-wise practice questions and timed mock tests for PSU and government finance and accounting examinations.', 'AAI Finance question-set PDFs for focused revision. Free for registered students.');
      }
      body = body.replace('>Courses</a>', '>All Courses</a>');
    }
    out = out.replace(re, (_, open, close) => `${open}${body}${close.startsWith("\n") ? close : `\n${close}`}`);
  }
  return out;
}

export function listPages(dir = publicDir) {
  const found = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, entry.name);
    if (entry.isDirectory()) found.push(...listPages(p));
    else if (entry.name.endsWith(".html")) found.push(p);
  }
  return found.sort();
}

export function build({ check = false, year = new Date().getFullYear() } = {}) {
  const partials = {
    header: readFileSync(join(root, "partials", "header.html"), "utf8"),
    footer: readFileSync(join(root, "partials", "footer.html"), "utf8"),
  };
  const pageExists = (href) => existsSync(join(publicDir, ...href.split("/").filter(Boolean), "index.html"));
  const stale = [];
  for (const file of listPages()) {
    const html = readFileSync(file, "utf8");
    const next = renderPage(html, pagePath(file), partials, pageExists, year);
    if (next !== html) {
      stale.push(pagePath(file));
      if (!check) writeFileSync(file, next);
    }
  }
  return stale;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const check = process.argv.includes("--check");
  const stale = build({ check });
  if (check && stale.length) {
    console.error(`pages out of date (run npm run build:pages): ${stale.join(", ")}`);
    process.exit(1);
  }
  console.log(check ? "pages up to date" : `pages rendered (${stale.length} updated)`);
}
