import { ReactNode } from "react";
import { CheckSquare, Square } from "lucide-react";

const INLINE_TOKEN_RE = /(`[^`]+`|\*\*[^*]+\*\*|\[[^\]]+\]\(https?:\/\/[^)\s]+\)|https?:\/\/[^\s<]+)/g;

function renderInline(text: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  let lastIndex = 0;
  INLINE_TOKEN_RE.lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = INLINE_TOKEN_RE.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }
    const token = match[0];
    if (token.startsWith("`") && token.endsWith("`")) {
      nodes.push(
        <code
          key={match.index}
          className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[12px] text-indigo-200"
        >
          {token.slice(1, -1)}
        </code>,
      );
    } else if (token.startsWith("**") && token.endsWith("**")) {
      nodes.push(
        <strong key={match.index} className="font-semibold text-slate-100">
          {token.slice(2, -2)}
        </strong>,
      );
    } else if (token.startsWith("[")) {
      const split = token.match(/^\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)$/);
      if (split) {
        nodes.push(
          <a
            key={match.index}
            href={split[2]}
            target="_blank"
            rel="noreferrer"
            className="text-indigo-300 underline decoration-indigo-500/50 hover:text-indigo-200"
          >
            {split[1]}
          </a>,
        );
      } else {
        nodes.push(token);
      }
    } else {
      nodes.push(
        <a
          key={match.index}
          href={token}
          target="_blank"
          rel="noreferrer"
          className="break-all text-indigo-300 underline decoration-indigo-500/50 hover:text-indigo-200"
        >
          {token}
        </a>,
      );
    }
    lastIndex = match.index + token.length;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }
  return nodes;
}

export function MarkdownView({ content }: { content: string }) {
  if (!content.trim()) {
    return <p className="text-sm italic text-slate-500">No description provided.</p>;
  }

  const lines = content.replace(/\r\n/g, "\n").split("\n");
  const blocks: ReactNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    // Fenced code block
    if (line.trim().startsWith("```")) {
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i].trim().startsWith("```")) {
        codeLines.push(lines[i]);
        i += 1;
      }
      i += 1;
      blocks.push(
        <pre
          key={`code-${i}`}
          className="overflow-x-auto rounded-xl border border-slate-800 bg-slate-950 p-3 font-mono text-xs text-slate-200"
        >
          <code>{codeLines.join("\n")}</code>
        </pre>,
      );
      continue;
    }

    if (!line.trim()) {
      i += 1;
      continue;
    }

    // Headings
    const headingMatch = line.match(/^(#{1,3})\s+(.+)$/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const text = headingMatch[2];
      const cls =
        level === 1
          ? "text-lg font-semibold text-slate-100"
          : level === 2
            ? "text-base font-semibold text-slate-100"
            : "text-sm font-semibold text-slate-200";
      blocks.push(
        <h3 key={`h-${i}`} className={`${cls} pt-1`}>
          {renderInline(text)}
        </h3>,
      );
      i += 1;
      continue;
    }

    // Blockquote
    if (line.trim().startsWith(">")) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith(">")) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ""));
        i += 1;
      }
      blocks.push(
        <blockquote
          key={`q-${i}`}
          className="border-l-2 border-indigo-500/60 pl-3 text-sm italic text-slate-300"
        >
          {quoteLines.map((ql, idx) => (
            <p key={idx}>{renderInline(ql)}</p>
          ))}
        </blockquote>,
      );
      continue;
    }

    // Bullet & GFM task list
    if (/^\s*[-*]\s+/.test(line)) {
      const items: ReactNode[] = [];
      while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) {
        const rawItem = lines[i].replace(/^\s*[-*]\s+/, "");
        const taskMatch = rawItem.match(/^\[([ xX])\]\s+(.*)$/);
        if (taskMatch) {
          const checked = taskMatch[1].toLowerCase() === "x";
          items.push(
            <li key={`li-${i}`} className="flex items-start gap-2 text-sm text-slate-200">
              {checked ? (
                <CheckSquare className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
              ) : (
                <Square className="mt-0.5 h-4 w-4 shrink-0 text-slate-500" />
              )}
              <span className={checked ? "text-slate-400 line-through" : ""}>
                {renderInline(taskMatch[2])}
              </span>
            </li>,
          );
        } else {
          items.push(
            <li key={`li-${i}`} className="ml-4 list-disc text-sm text-slate-200">
              {renderInline(rawItem)}
            </li>,
          );
        }
        i += 1;
      }
      blocks.push(
        <ul key={`ul-${i}`} className="space-y-1.5">
          {items}
        </ul>,
      );
      continue;
    }

    // Ordered list
    if (/^\s*\d+\.\s+/.test(line)) {
      const items: ReactNode[] = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        const rawItem = lines[i].replace(/^\s*\d+\.\s+/, "");
        items.push(
          <li key={`ol-${i}`} className="ml-4 list-decimal text-sm text-slate-200">
            {renderInline(rawItem)}
          </li>,
        );
        i += 1;
      }
      blocks.push(
        <ol key={`olgrp-${i}`} className="space-y-1.5">
          {items}
        </ol>,
      );
      continue;
    }

    // Paragraph
    const paraLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !lines[i].trim().startsWith("```") &&
      !lines[i].trim().startsWith(">") &&
      !/^#{1,3}\s+/.test(lines[i]) &&
      !/^\s*[-*]\s+/.test(lines[i]) &&
      !/^\s*\d+\.\s+/.test(lines[i])
    ) {
      paraLines.push(lines[i]);
      i += 1;
    }
    blocks.push(
      <p key={`p-${i}`} className="text-sm leading-relaxed text-slate-200">
        {renderInline(paraLines.join(" "))}
      </p>,
    );
  }

  return <div className="space-y-3">{blocks}</div>;
}
