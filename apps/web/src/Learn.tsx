/** A link to the page of the docs that explains this, such as "concepts/wal". The pages are in docs/guide. */
export function Learn({ page, children = "Learn more" }: { page: string; children?: string }) {
  const [path, anchor] = page.split("#");
  return (
    <a className="learn" href={`/docs/${path}.html${anchor ? `#${anchor}` : ""}`} target="postgres-route-docs">{children}</a>
  );
}
