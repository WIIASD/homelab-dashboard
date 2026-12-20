import { CheckSquare, Square } from "lucide-react";
import Markdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";

type HastNodeLike = {
  type?: string;
  tagName?: string;
  properties?: Record<string, unknown>;
  children?: HastNodeLike[];
};

function isCheckedTaskItem(node: HastNodeLike | undefined): boolean {
  if (!node?.children) return false;
  for (const child of node.children) {
    if (child.tagName === "input" && child.properties?.type === "checkbox") {
      return Boolean(child.properties?.checked);
    }
    if (child.tagName === "p" && isCheckedTaskItem(child)) {
      return true;
    }
  }
  return false;
}

const markdownComponents: Components = {
  h1: ({ children }) => (
    <h1 className="border-b border-slate-800 pb-1.5 pt-2 text-lg font-semibold text-slate-100 first:pt-0">
      {children}
    </h1>
  ),
  h2: ({ children }) => (
    <h2 className="border-b border-slate-800/80 pb-1 pt-2 text-base font-semibold text-slate-100 first:pt-0">
      {children}
    </h2>
  ),
  h3: ({ children }) => (
    <h3 className="pt-1.5 text-[15px] font-semibold text-slate-100 first:pt-0">{children}</h3>
  ),
  h4: ({ children }) => (
    <h4 className="pt-1 text-sm font-semibold text-slate-200 first:pt-0">{children}</h4>
  ),
  h5: ({ children }) => (
    <h5 className="pt-1 text-xs font-semibold uppercase tracking-wide text-slate-300 first:pt-0">
      {children}
    </h5>
  ),
  h6: ({ children }) => (
    <h6 className="pt-1 text-xs font-semibold text-slate-400 first:pt-0">{children}</h6>
  ),
  p: ({ children }) => <p className="text-sm leading-relaxed text-slate-200">{children}</p>,
  ul: ({ className, children }) => {
    const isTaskList = className?.includes("contains-task-list");
    return (
      <ul
        className={
          isTaskList
            ? "list-none space-y-1.5 pl-0 [&>li>ul]:mt-1.5"
            : "list-disc space-y-1.5 pl-5 marker:text-slate-500 [&>li>ol]:mt-1.5 [&>li>ul]:mt-1.5"
        }
      >
        {children}
      </ul>
    );
  },
  ol: ({ children }) => (
    <ol className="list-decimal space-y-1.5 pl-5 marker:font-mono marker:text-xs marker:text-slate-400 [&>li>ol]:mt-1.5 [&>li>ul]:mt-1.5">
      {children}
    </ol>
  ),
  li: ({ className, node, children }) => {
    if (className?.includes("task-list-item")) {
      const checked = isCheckedTaskItem(node as HastNodeLike | undefined);
      return (
        <li
          className={`relative pl-6 text-sm leading-relaxed ${
            checked ? "text-slate-400 line-through" : "text-slate-200"
          }`}
        >
          {children}
        </li>
      );
    }
    return (
      <li className="text-sm leading-relaxed text-slate-200 [&>p:last-child]:mb-0 [&>p]:mb-1.5">
        {children}
      </li>
    );
  },
  input: ({ type, checked }) => {
    if (type !== "checkbox") return null;
    return checked ? (
      <CheckSquare
        aria-label="Completed task"
        className="absolute left-0 top-0.5 h-4 w-4 text-emerald-400"
      />
    ) : (
      <Square
        aria-label="Incomplete task"
        className="absolute left-0 top-0.5 h-4 w-4 text-slate-500"
      />
    );
  },
  table: ({ children }) => (
    <div className="my-2 overflow-x-auto rounded-xl border border-slate-800 bg-slate-950/60">
      <table className="w-full border-collapse text-left text-xs text-slate-200">{children}</table>
    </div>
  ),
  thead: ({ children }) => (
    <thead className="border-b border-slate-800 bg-slate-900/90 text-slate-100">{children}</thead>
  ),
  tbody: ({ children }) => <tbody className="divide-y divide-slate-800/80">{children}</tbody>,
  tr: ({ children }) => <tr className="transition-colors hover:bg-slate-900/50">{children}</tr>,
  th: ({ style, children }) => (
    <th style={style} className="whitespace-nowrap px-3 py-2 font-semibold text-slate-200">
      {children}
    </th>
  ),
  td: ({ style, children }) => (
    <td style={style} className="px-3 py-2 align-top text-slate-300">
      {children}
    </td>
  ),
  pre: ({ children }) => (
    <pre className="overflow-x-auto rounded-xl border border-slate-800 bg-slate-950 p-3 font-mono text-xs leading-relaxed text-slate-200 [&>code]:rounded-none [&>code]:bg-transparent [&>code]:p-0 [&>code]:text-inherit">
      {children}
    </pre>
  ),
  code: ({ className, children }) => (
    <code
      className={`rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[12px] text-indigo-200${
        className ? ` ${className}` : ""
      }`}
    >
      {children}
    </code>
  ),
  blockquote: ({ children }) => (
    <blockquote className="space-y-1.5 border-l-2 border-indigo-500/60 pl-3 text-sm italic text-slate-300">
      {children}
    </blockquote>
  ),
  strong: ({ children }) => <strong className="font-semibold text-slate-100">{children}</strong>,
  em: ({ children }) => <em className="italic text-slate-200">{children}</em>,
  del: ({ children }) => <del className="text-slate-400 line-through">{children}</del>,
  hr: () => <hr className="my-3 border-slate-800" />,
  a: ({ href, children }) => (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className="break-words text-indigo-300 underline decoration-indigo-500/50 hover:text-indigo-200"
    >
      {children}
    </a>
  ),
  img: ({ src, alt }) => (
    <img
      src={src}
      alt={alt ?? ""}
      loading="lazy"
      className="max-w-full rounded-xl border border-slate-800"
    />
  ),
};

export function MarkdownView({ content }: { content: string }) {
  if (!content.trim()) {
    return <p className="text-sm italic text-slate-500">No description provided.</p>;
  }

  return (
    <div className="space-y-3 break-words text-sm leading-relaxed text-slate-200">
      <Markdown remarkPlugins={[remarkGfm]} components={markdownComponents}>
        {content}
      </Markdown>
    </div>
  );
}
