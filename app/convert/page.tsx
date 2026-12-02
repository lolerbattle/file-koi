import type { Metadata } from "next";
import { ShieldIcon } from "@/components/icons";
import ImageConverter from "./image-converter";

export const metadata: Metadata = { title: "Convert" };

export default function Page() {
  return (
    <section className="mx-auto max-w-2xl px-4 py-16 sm:px-6 sm:py-20">
      <div className="text-center">
        <h1 className="text-4xl font-semibold tracking-[-0.03em] text-zinc-900 sm:text-5xl">
          Convert files
        </h1>
        <p className="mt-4 text-lg text-zinc-500">
          Turn PNG, JPEG, WebP and AVIF images into PNG, JPEG, WebP or HTML,
          HTML pages into images, and MP4 videos into MP3 audio, one at a
          time or many at once.
        </p>
      </div>

      <div className="mt-10">
        <ImageConverter />
      </div>

      <p className="mt-6 flex items-center justify-center gap-2 text-sm text-zinc-500">
        <ShieldIcon className="size-4" />
        Converted on your device. Your files are never uploaded.
      </p>
    </section>
  );
}
