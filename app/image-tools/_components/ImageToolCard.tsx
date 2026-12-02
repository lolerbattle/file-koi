import Link from "next/link";
import type { ReactNode, SVGProps } from "react";
import { ArrowRightIcon } from "@/components/icons";

type IconProps = SVGProps<SVGSVGElement>;

function Base({ children, ...props }: IconProps & { children: ReactNode }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...props}
    >
      {children}
    </svg>
  );
}

/** Four arrows pointing in towards the centre: "make it smaller". */
export function CompressIcon(props: IconProps) {
  return (
    <Base {...props}>
      <path d="M4 4l5 5M9 5v4H5" />
      <path d="M20 4l-5 5M15 5v4h4" />
      <path d="M4 20l5-5M9 19v-4H5" />
      <path d="M20 20l-5-5M15 19v-4h4" />
    </Base>
  );
}

/** A small picture growing into a bigger frame: "make it bigger". */
export function UpscaleIcon(props: IconProps) {
  return (
    <Base {...props}>
      <rect x="3" y="11" width="10" height="10" rx="1.5" />
      <path d="M3 19l3-3 2.5 2.5L10 17l3 3" />
      <path d="M13 3h8v8" />
      <path d="M21 3l-7 7" />
    </Base>
  );
}

/** Crop marks with a small rotate arrow: "cut it out, turn it". */
export function CropIcon(props: IconProps) {
  return (
    <Base {...props}>
      <path d="M6 2v14a2 2 0 0 0 2 2h14" />
      <path d="M2 6h14a2 2 0 0 1 2 2v6" />
      <path d="M21 4.5A5 5 0 0 0 13.5 3" />
      <path d="M21 1.5v3h-3" />
    </Base>
  );
}

const icons = { compress: CompressIcon, upscale: UpscaleIcon, crop: CropIcon };

export type ImageTool = {
  name: string;
  href: string;
  icon: keyof typeof icons;
  description: string;
};

/**
 * Same look as the shared ToolCard, but with icons that only the image
 * tools need. Kept local so the shared components stay untouched.
 */
export default function ImageToolCard({ tool }: { tool: ImageTool }) {
  const Icon = icons[tool.icon];

  return (
    <Link
      href={tool.href}
      className="group flex flex-col rounded-2xl border border-zinc-200 bg-white p-6 transition hover:border-accent/30 hover:shadow-[0_8px_30px_-12px_rgba(59,78,245,0.25)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
    >
      <span className="flex size-10 items-center justify-center rounded-xl bg-zinc-100 text-zinc-700 transition group-hover:bg-accent-soft group-hover:text-accent">
        <Icon className="size-5" />
      </span>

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
