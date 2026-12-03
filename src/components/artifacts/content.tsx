import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { cn } from "cn";
import type { ArtifactContent } from "@/shared/contracts/artifacts";

export function ArtifactContentView({ content, embedded = false }: {
  content: Exclude<ArtifactContent, { kind: "slide_deck" }>; embedded?: boolean;
}) {
  if (content.kind === "document") {
    return <article className={cn("artifact-document mx-auto w-full max-w-[72ch] min-w-0 overflow-x-auto px-4 py-6 leading-relaxed wrap-anywhere sm:px-6",
      embedded && "my-4 w-[calc(100%-2rem)] rounded-lg border bg-background text-sm @lg:my-5 @lg:w-[calc(100%-2.5rem)]")}
      data-embedded={embedded || undefined}
      aria-label="文档预览">
      <ReactMarkdown skipHtml remarkPlugins={[remarkGfm]} disallowedElements={["img"]}
        components={{ a: ({ children }) => <span className="underline decoration-dotted">{children}</span> }}>
        {content.spec.markdown}
      </ReactMarkdown>
    </article>;
  }
  const { columns, rows } = content.spec;
  return <section className="mx-auto w-full min-w-0 max-w-5xl px-4 py-6 sm:px-6" aria-label="表格预览">
    <p className="mb-3 text-sm text-muted-foreground">{rows.length} 行 · {columns.length} 列</p>
    <div className="overflow-x-auto rounded-lg border bg-background focus-visible:outline-2" tabIndex={0} role="region" aria-label="表格数据">
      <table className="w-full min-w-max text-left text-sm">
        <thead className="bg-muted"><tr>{columns.map((column, index) => <th key={index} scope="col" className="px-3 py-2.5 font-medium">{column}</th>)}</tr></thead>
        <tbody className="divide-y">{rows.map((row, rowIndex) => <tr key={rowIndex} className="hover:bg-muted/40">
          {row.map((cell, column) => <td key={column} className="max-w-[20rem] min-w-24 px-3 py-2.5 align-top whitespace-pre-wrap wrap-anywhere">{cell ?? ""}</td>)}
        </tr>)}</tbody>
      </table>
    </div>
  </section>;
}
