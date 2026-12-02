export type ToolIcon = "convert" | "annotate" | "image" | "combine" | "library";

export type Tool = {
  slug: string;
  name: string;
  href: string;
  icon: ToolIcon;
  /** Shown on the homepage card. */
  description: string;
  /** One line, shown on the tool's own page. */
  tagline: string;
  badge?: string;
  /** Whether the tool appears in the navbar's centre links. */
  inNav: boolean;
};

export const tools: Tool[] = [
  {
    slug: "convert",
    name: "Convert",
    href: "/convert",
    icon: "convert",
    description:
      "Change a file's format: PDF to slides, slides to PDF, HEIC photo to JPG, or pull the audio out of a video.",
    tagline: "Change a file from one format to another.",
    badge: "Most used",
    inNav: true,
  },
  {
    slug: "annotate",
    name: "Annotate",
    href: "/annotate",
    icon: "annotate",
    description:
      "Mark up a page or a photo with highlights, arrows, typed text and little sticky notes, then save a clean copy.",
    tagline: "Mark up pages and photos, then save a clean copy.",
    inNav: true,
  },
  {
    slug: "image-tools",
    name: "Image tools",
    href: "/image-tools",
    icon: "image",
    description:
      "Crop and straighten a picture, shrink the file size, or double the resolution for printing.",
    tagline: "Crop, straighten, shrink or upscale your pictures.",
    inNav: true,
  },
  {
    slug: "combine",
    name: "Combine",
    href: "/combine",
    icon: "combine",
    description:
      "Gather notes, instructions and documents into one tidy PDF or one text file you can hand to an AI.",
    tagline: "Merge several files into one PDF or one text file.",
    inNav: true,
  },
  {
    slug: "library",
    name: "Library",
    href: "/library",
    icon: "library",
    description:
      "Sign in and every file you process is kept privately, ready to download again whenever you need it.",
    tagline: "Every file you have processed, kept privately in one place.",
    inNav: false,
  },
];

export const navTools = tools.filter((tool) => tool.inNav);

export function getTool(slug: string): Tool {
  const tool = tools.find((t) => t.slug === slug);
  if (!tool) throw new Error(`Unknown tool: ${slug}`);
  return tool;
}
