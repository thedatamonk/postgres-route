// The docs site. Its pages are the Markdown files in docs/guide, which GitHub can show too.
import { defineConfig } from "vitepress";

export default defineConfig({
  title: "postgres-route",
  description: "See what Postgres does under the hood when it runs your SQL.",
  srcDir: "../../docs/guide",
  base: "/docs/",
  head: [["link", { rel: "icon", href: "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'%3E%3Cpath fill='%23336791' d='M1 2h3v12H1zM6 6h3v8H6z'/%3E%3Cpath fill='%23b5472b' d='M11 2h3v12h-3z'/%3E%3C/svg%3E" }]],
  appearance: false, // the app is light only, and so are the screenshots
  markdown: {
    theme: "github-light",
    config(md) {
      // ```mermaid blocks become diagrams, drawn in the browser by theme/Mermaid.vue.
      const fence = md.renderer.rules.fence!;
      md.renderer.rules.fence = (tokens, i, ...rest) =>
        tokens[i]!.info.trim() === "mermaid"
          ? `<Mermaid code="${encodeURIComponent(tokens[i]!.content)}" />`
          : fence(tokens, i, ...rest);
    },
  },
  vite: { server: { fs: { allow: ["../.."] } } },
  themeConfig: {
    search: { provider: "local" },
    outline: { level: [2, 3] },
    nav: [{ text: "Open the app", link: "http://127.0.0.1:5173/", target: "_self" }],
    sidebar: [
      { text: "Start here", items: [
        { text: "Introduction", link: "/" },
        { text: "Getting started", link: "/getting-started" },
      ] },
      { text: "Tutorials", items: [
        { text: "Cold and warm lookup", link: "/tutorials/cold-and-warm" },
        { text: "HOT and normal updates", link: "/tutorials/hot-updates" },
        { text: "Full scan", link: "/tutorials/full-scan" },
        { text: "Checkpoints", link: "/tutorials/checkpoints" },
        { text: "Vacuum and dead rows", link: "/tutorials/vacuum" },
      ] },
      { text: "Concepts", items: [
        { text: "Pages and files", link: "/concepts/pages" },
        { text: "The buffer pool", link: "/concepts/buffer-pool" },
        { text: "The OS page cache", link: "/concepts/os-cache" },
        { text: "The read path", link: "/concepts/read-path" },
        { text: "WAL and checkpoints", link: "/concepts/wal" },
        { text: "MVCC and row versions", link: "/concepts/mvcc" },
        { text: "HOT updates", link: "/concepts/hot" },
        { text: "The ring buffer", link: "/concepts/ring-buffer" },
        { text: "Query plans", link: "/concepts/plans" },
      ] },
      { text: "Reference", items: [
        { text: "Reading the views", link: "/views" },
        { text: "Browsing the data", link: "/data" },
        { text: "How it works", link: "/how-it-works" },
        { text: "Accuracy and limits", link: "/limits" },
        { text: "Troubleshooting", link: "/troubleshooting" },
        { text: "Glossary", link: "/glossary" },
      ] },
    ],
  },
});
