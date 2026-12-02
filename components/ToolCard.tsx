import Link from "next/link";
import type { Tool, ToolIcon } from "@/lib/tools";
import {
  AnnotateIcon,
  ArrowRightIcon,
  CombineIcon,
  ConvertIcon,
  ImageToolsIcon,
  LibraryIcon,
} from "./icons";

const icons: Record<ToolIcon, typeof ConvertIcon> = {
  convert: ConvertIcon,
  annotate: AnnotateIcon,
  image: ImageToolsIcon,
  combine: CombineIcon,
  library: LibraryIcon,
};

export default function ToolCard({ tool }: { tool: Tool }) {
  const Icon = icons[tool.icon];

  return (
    <Link
      href={tool.href}
      className="group flex flex-col rounded-2xl border border-zinc-200 bg-white p-6 transition hover:border-accent/30 hover:shadow-[0_8px_30px_-12px_rgba(59,78,245,0.25)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
    >
      <div className="flex items-start justify-between">
        <span className="flex size-10 items-center justify-center rounded-xl bg-zinc-100 text-zinc-700 transition group-hover:bg-accent-soft group-hover:text-accent">
          <Icon className="size-5" />
        </span>
        {tool.badge && (
          <span className="rounded-full bg-accent-soft px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wide text-accent-strong">
            {tool.badge}
          </span>
        )}
      </div>

      <h3 className="mt-5 text-lg font-semibold tracking-tight text-zinc-900">
        {tool.name}
      </h3>
      <p className="mt-2 flex-1 text-sm leading-relaxed text-zinc-500">
        {tool.description}
      </p>

      <span className="mt-6 inline-flex items-center gap-1.5 text-sm font-medium text-zinc-900">
        Open
        <ArrowRightIcon className="size-4 transition group-hover:translate-x-0.5" />
      </span>
    </Link>
  );
}
