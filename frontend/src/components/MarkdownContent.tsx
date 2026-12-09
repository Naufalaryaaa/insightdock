"use client";

import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

interface MarkdownContentProps {
  content: string;
  compact?: boolean;
}

export function MarkdownContent({
  content,
  compact = false,
}: MarkdownContentProps) {
  return (
    <div
      className={
        compact
          ? "markdown-body text-[13px] leading-[1.65] text-zinc-300 space-y-2 break-words"
          : "markdown-body text-[15px] leading-[1.7] text-zinc-200 space-y-3 break-words max-w-[72ch]"
      }
    >
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          h1: ({ children }) => (
            <h1
              className={
                compact
                  ? "text-sm font-semibold tracking-tight text-white mt-3 first:mt-0 mb-1"
                  : "text-lg font-semibold tracking-tight text-white mt-5 first:mt-0 mb-2"
              }
            >
              {children}
            </h1>
          ),
          h2: ({ children }) => (
            <h2
              className={
                compact
                  ? "text-[13px] font-semibold tracking-tight text-zinc-100 mt-3 first:mt-0 mb-1"
                  : "text-base font-semibold tracking-tight text-white mt-4 first:mt-0 mb-1.5"
              }
            >
              {children}
            </h2>
          ),
          h3: ({ children }) => (
            <h3
              className={
                compact
                  ? "text-[13px] font-medium text-zinc-100 mt-2.5 first:mt-0 mb-0.5"
                  : "text-[15px] font-semibold text-zinc-100 mt-3.5 first:mt-0 mb-1"
              }
            >
              {children}
            </h3>
          ),
          p: ({ children }) => (
            <p
              className={
                compact
                  ? "leading-[1.65] text-zinc-300"
                  : "leading-[1.7] text-zinc-200"
              }
            >
              {children}
            </p>
          ),
          strong: ({ children }) => (
            <strong className="font-semibold text-white">{children}</strong>
          ),
          em: ({ children }) => (
            <em className="italic text-zinc-300">{children}</em>
          ),
          ul: ({ children }) => (
            <ul className="list-disc pl-5 space-y-1.5 text-zinc-200 marker:text-zinc-500">
              {children}
            </ul>
          ),
          ol: ({ children }) => (
            <ol className="list-decimal pl-5 space-y-1.5 text-zinc-200 marker:text-zinc-500">
              {children}
            </ol>
          ),
          li: ({ children }) => (
            <li className="leading-[1.65] pl-0.5">{children}</li>
          ),
          blockquote: ({ children }) => (
            <blockquote className="rounded-xl border border-white/[0.08] bg-white/[0.02] px-4 py-2.5 text-zinc-300 italic">
              {children}
            </blockquote>
          ),
          a: ({ href, children }) => (
            <a
              href={href}
              target="_blank"
              rel="noreferrer"
              className="text-blue-400 underline decoration-blue-400/35 underline-offset-2 hover:text-blue-300"
            >
              {children}
            </a>
          ),
          hr: () => <hr className="border-white/[0.07] my-4" />,
          pre: ({ children }) => (
            <pre className="overflow-x-auto rounded-xl border border-white/[0.08] bg-[#0b0b0e] p-3.5 font-mono text-xs text-zinc-200 [&_code]:bg-transparent [&_code]:p-0 [&_code]:text-zinc-200 [&_code]:border-0">
              {children}
            </pre>
          ),
          code: ({ className, children, ...props }) => {
            const isBlock = Boolean(className);
            if (isBlock) {
              return (
                <code className={`${className} font-mono text-xs`} {...props}>
                  {children}
                </code>
              );
            }
            return (
              <code
                className="rounded-md bg-white/[0.07] px-1.5 py-0.5 font-mono text-[13px] text-zinc-100"
                {...props}
              >
                {children}
              </code>
            );
          },
          table: ({ children }) => (
            <div className="overflow-x-auto rounded-xl border border-white/[0.08]">
              <table className="w-full text-left text-xs border-collapse tabular-nums">
                {children}
              </table>
            </div>
          ),
          thead: ({ children }) => (
            <thead className="bg-white/[0.03] text-zinc-400 border-b border-white/[0.08]">
              {children}
            </thead>
          ),
          tbody: ({ children }) => (
            <tbody className="divide-y divide-white/[0.05]">{children}</tbody>
          ),
          th: ({ children }) => (
            <th className="px-3.5 py-2.5 font-medium">{children}</th>
          ),
          td: ({ children }) => (
            <td className="px-3.5 py-2.5 text-zinc-200">{children}</td>
          ),
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
}
