// Vite plugin: one tool, many SEO landing pages (see pages.config.js).
//
// Every page is index.html with its own <title>, meta, h1, text and starting
// settings baked into real HTML, so search engines see it without running JS.
//   dev:   /visa-photo-japan/ is rendered on the fly from index.html
//   build: dist/visa-photo-japan/index.html is written for every page,
//          plus sitemap.xml and robots.txt (when SITE_URL is set)
import fs from "node:fs";
import path from "node:path";

const esc = (s) => String(s)
  .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const urlPath = (p) => (p.slug ? `/${p.slug}/` : "/");

export function renderPage(html, page, pages, siteUrl) {
  const site = (siteUrl || "").replace(/\/$/, "");
  const canonical = site ? site + urlPath(page) : "";

  const jsonLd = page.faq?.length && {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: page.faq.map(([q, a]) => ({
      "@type": "Question", name: q, acceptedAnswer: { "@type": "Answer", text: a },
    })),
  };
  // JSON inside <script>: keep "</script>" from ending the tag early
  const json = (o) => JSON.stringify(o).replace(/</g, "\\u003c");

  const head = [
    canonical && `<link rel="canonical" href="${esc(canonical)}">`,
    `<meta property="og:type" content="website">`,
    `<meta property="og:title" content="${esc(page.title)}">`,
    `<meta property="og:description" content="${esc(page.desc)}">`,
    canonical && `<meta property="og:url" content="${esc(canonical)}">`,
    `<meta property="og:locale" content="th_TH">`,
    `<script type="application/json" id="preset">${json(page.preset || {})}</script>`,
    jsonLd && `<script type="application/ld+json">${json(jsonLd)}</script>`,
  ].filter(Boolean).join("\n");

  const faq = page.faq?.length
    ? `<h2>คำถามที่พบบ่อย</h2>\n` + page.faq.map(([q, a]) =>
        `<details><summary>${esc(q)}</summary><p>${esc(a)}</p></details>`).join("\n")
    : "";
  const content = `<section class="seo-content">${page.content || ""}\n${faq}</section>`;

  const links = `<nav class="seo-links" aria-label="เครื่องมืออื่น">` + pages.map((p) =>
    p === page
      ? `<span aria-current="page">${esc(p.nav)}</span>`
      : `<a href="${urlPath(p)}">${esc(p.nav)}</a>`).join("") + `</nav>`;

  // function replacers: page text may contain "$" without being read as a pattern
  return html
    .replace(/<title>[\s\S]*?<\/title>/, () => `<title>${esc(page.title)}</title>`)
    .replace(/(<meta name="description" content=")[^"]*(")/, (_, a, b) => a + esc(page.desc) + b)
    .replace(/(<h1 id="pageTitle">)[\s\S]*?(<\/h1>)/, (_, a, b) => a + esc(page.h1) + b)
    .replace(/(<p id="pageLead">)[\s\S]*?(<\/p>)/, (_, a, b) => a + esc(page.lead) + b)
    .replace("<!--seo:head-->", () => head)
    .replace("<!--seo:content-->", () => content)
    .replace("<!--seo:links-->", () => links);
}

export default function seoPages({ pages, siteUrl }) {
  const bySlug = new Map(pages.map((p) => [p.slug, p]));
  let outDir = "dist";

  return {
    name: "seo-pages",

    configResolved(cfg) { outDir = path.resolve(cfg.root, cfg.build.outDir); },

    // dev: map /<slug> and /<slug>/ to index.html rendered as that page
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const [pathname] = req.url.split("?");
        let slug;
        try { slug = decodeURIComponent(pathname).replace(/^\/|\/(index\.html)?$/g, ""); }
        catch { return next(); }
        if (!slug || !bySlug.has(slug)) return next();
        if (!pathname.endsWith("/") && !pathname.endsWith(".html")) {
          res.writeHead(301, { Location: `/${slug}/` });
          return res.end();
        }
        try {
          const raw = fs.readFileSync(path.resolve(server.config.root, "index.html"), "utf8");
          const html = await server.transformIndexHtml("/index.html", renderPage(raw, bySlug.get(slug), pages, siteUrl), req.originalUrl);
          res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
          res.end(html);
        } catch (e) { next(e); }
      });
    },

    // dev: the home page itself ("/") goes through the normal index.html path
    transformIndexHtml: {
      order: "pre",
      handler(html, ctx) {
        if (!ctx.server || !html.includes("<!--seo:head-->")) return html;   // build: handled below
        return renderPage(html, bySlug.get(""), pages, siteUrl);
      },
    },

    // build: dist/index.html still has the markers; write one copy per page
    closeBundle() {
      const indexFile = path.join(outDir, "index.html");
      if (!fs.existsSync(indexFile)) return;
      const built = fs.readFileSync(indexFile, "utf8");
      if (!built.includes("<!--seo:head-->")) return;

      for (const page of pages) {
        const file = path.join(outDir, page.slug, "index.html");
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, renderPage(built, page, pages, siteUrl));
      }

      if (siteUrl) {
        const site = siteUrl.replace(/\/$/, "");
        const today = new Date().toISOString().slice(0, 10);
        fs.writeFileSync(path.join(outDir, "sitemap.xml"),
          `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` +
          pages.map((p) => `  <url><loc>${esc(site + urlPath(p))}</loc><lastmod>${today}</lastmod></url>`).join("\n") +
          `\n</urlset>\n`);
        fs.writeFileSync(path.join(outDir, "robots.txt"), `User-agent: *\nAllow: /\nSitemap: ${site}/sitemap.xml\n`);
      } else {
        this.warn("SITE_URL is not set: canonical links, sitemap.xml and robots.txt were skipped. Set it in .env (e.g. SITE_URL=https://example.com).");
      }
      console.log(`  seo-pages: wrote ${pages.length} pages`);
    },
  };
}
