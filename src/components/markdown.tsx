import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";

const documentComponents: Components = {
  a: ({ children }) => <span className="underline decoration-dotted">{children}</span>,
};

const messageComponents: Components = {
  a: ({ href, children }) => href ? <a href={href} target="_blank" rel="noopener noreferrer"
    className="rounded-sm underline underline-offset-2 focus-visible:outline-2">{children}</a> : <span>{children}</span>,
  table: ({ children }) => <div role="region" aria-label="消息表格" tabIndex={0}
    className="max-w-full overflow-x-auto rounded-md border focus-visible:outline-2">
    <table className="w-full min-w-max text-left">{children}</table>
  </div>,
  pre: ({ children }) => <pre tabIndex={0} className="max-w-full focus-visible:outline-2">{children}</pre>,
};

export function Markdown({ text, document = false }: { text: string; document?: boolean }) {
  return <ReactMarkdown skipHtml={document} remarkPlugins={[remarkGfm]} disallowedElements={["img"]}
    components={document ? documentComponents : messageComponents}>
    {text}
  </ReactMarkdown>;
}
