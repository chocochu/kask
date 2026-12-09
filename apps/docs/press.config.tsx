import { createPress, recommendedPreset, selectTreeRoot } from "fumapress";
import { linkValidationPlugin } from "fumapress/plugins/link-validation";
import takumiWasm from "fumapress/plugins/takumi.wasm";
import { metaSchema, pageSchema } from "fumapress/schema";
import { defineDocs } from "fumadocs-mdx/macro";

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

export const app = createPress({
  docs: docs.toFumadocsSource({ baseDir: "docs" }),
}).plugins(linkValidationPlugin());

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
    ogImage: {
      options: {
        module: takumiWasm,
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
        href: "https://fonts.googleapis.com/css2?family=Geist:wght@400..700&family=JetBrains+Mono:wght@400..600&display=swap",
      },
    },
  ],
  ui: {
    layoutProps: {
      nav: {
        title: (
          <span className="inline-flex items-center gap-2 font-semibold tracking-tight">
            <img src="/icon.svg" alt="" width={20} height={20} className="size-5 rounded-[5px]" />
            kask
          </span>
        ),
      },
      links: [
        { url: "/docs", text: "Docs", active: "nested-url" },
        { url: "/docs/reference/commands", text: "Commands" },
        { url: "/docs/guides/mcp-server", text: "MCP" },
      ],
    },
    renderPage(props) {
      if (props.type === "docs") {
        return props.renderDefault({
          layout: "docs",
          layoutProps: {
            tree: selectTreeRoot(props.layoutProps.tree, "docs"),
          },
        });
      }
      return props.renderDefault();
    },
  },
});
