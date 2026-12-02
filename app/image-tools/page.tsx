import type { Metadata } from "next";
import ImageToolCard, { type ImageTool } from "./_components/ImageToolCard";

export const metadata: Metadata = { title: "Image tools" };

const imageTools: ImageTool[] = [
  {
    name: "Compress",
    href: "/image-tools/compress",
    icon: "compress",
    description:
      "Make your pictures smaller so they're quicker to send and upload, without them looking worse.",
  },
  {
    name: "Upscale",
    href: "/image-tools/upscale",
    icon: "upscale",
    description:
      "Make a small or blurry picture bigger and sharper, ready for printing or a big screen.",
  },
  {
    name: "Crop & rotate",
    href: "/image-tools/crop",
    icon: "crop",
    description:
      "Cut out the part you want, straighten a wonky photo, or resize it to fit.",
  },
];

export default function Page() {
  return (
    <section className="mx-auto max-w-5xl px-4 py-16 sm:px-6 sm:py-20">
      <h1 className="text-4xl font-semibold tracking-[-0.03em] text-zinc-900 sm:text-5xl">
        Image tools
      </h1>
      <p className="mt-4 text-lg text-zinc-500">
        What would you like to do with your pictures? Everything happens on
        your device, so your photos are never uploaded.
      </p>

      {/* One column on phones, three side by side once there's room (never 2 + 1). */}
      <div className="mt-10 grid gap-4 md:grid-cols-3">
        {imageTools.map((tool) => (
          <ImageToolCard key={tool.href} tool={tool} />
        ))}
      </div>
    </section>
  );
}
