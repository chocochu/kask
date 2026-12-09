import { createPress, recommendedPreset, selectTreeRoot } from "fumapress";
import { linkValidationPlugin } from "fumapress/plugins/link-validation";
import takumiWasm from "fumapress/plugins/takumi.wasm";
import { metaSchema, pageSchema } from "fumapress/schema";
import { defineDocs } from "fumadocs-mdx/macro";
import { KaskMark, OgCard } from "./src/components/brand";
import { resolveDocIcon } from "./src/components/doc-icons";

const docs = defineDocs({
  dir: "content/docs",
  docs: {
    schema: pageSchema,
    lastModified: true,
  },
  meta: {
    schema: metaSchema,
  },
});

const sectionTitles: Record<string, string> = {
  concepts: "Concepts",
  guides: "Guides",
  reference: "Reference",
};

export const app = createPress(
  {
    docs: docs.toFumadocsSource({ baseDir: "docs" }),
  },
  {
    icon: resolveDocIcon,
  },
).plugins(linkValidationPlugin());

export default app.config({
  site: {
    name: "kask",
    baseUrl: "https://kask.chocology.dev",
    git: {
      user: "chocochu",
      repo: "kask",
      branch: "main",
    },
  },
  preset: recommendedPreset({
    llms: {
      routes: "all",
    },
    rss: {
      title: "kask Documentation",
      description: "Local-first Agent Skills package manager and MCP server.",
    },
    ogImage: {
      options: {
        module: takumiWasm,
      },
      getImage(page) {
        return {
          node: (
            <OgCard
              title={page.data.title}
              description={page.data.description}
              section={sectionTitles[page.slugs[1] ?? ""] ?? "Docs"}
            />
          ),
        };
      },
    },
  }),
  head: [
    { tag: "link", attrs: { rel: "icon", type: "image/svg+xml", href: "/icon.svg" } },
    { tag: "link", attrs: { rel: "preconnect", href: "https://fonts.googleapis.com" } },
    {
      tag: "link",
      attrs: { rel: "preconnect", href: "https://fonts.gstatic.com", crossorigin: "" },
    },
    {
      tag: "link",
      attrs: {
        rel: "stylesheet",
        href: "https://fonts.googleapis.com/css2?family=Geist:wght@400..700&family=Geist+Mono:wght@400..600&display=swap",
      },
    },
  ],
  ui: {
    layoutProps: {
      nav: {
        title: (
          <span className="inline-flex items-center gap-2 text-[15px] font-semibold tracking-tight">
            <KaskMark className="size-5 text-brand" />
            kask
          </span>
        ),
      },
      links: [
        { url: "/docs", text: "Docs", active: "nested-url", on: "nav" },
        { url: "/docs/reference/commands", text: "Commands", on: "nav" },
        { url: "/docs/guides/mcp-server", text: "MCP", on: "nav" },
      ],
    },
    renderPage(props) {
      if (props.type === "docs") {
        return props.renderDefault({
          layout: "glass",
          layoutProps: {
            tree: selectTreeRoot(props.layoutProps.tree, "docs"),
          },
        });
      }
      return props.renderDefault();
    },
  },
});
