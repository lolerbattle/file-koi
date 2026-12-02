import type { Metadata } from "next";
import Link from "next/link";
import CropTool from "./CropTool";

export const metadata: Metadata = { title: "Crop & rotate images" };

export default function Page() {
  return (
    <section className="mx-auto max-w-5xl px-4 py-12 sm:px-6 sm:py-16">
      <Link
        href="/image-tools"
        className="text-sm text-zinc-500 underline-offset-4 hover:text-zinc-900 hover:underline"
      >
        ← Image tools
      </Link>
      <h1 className="mt-4 text-4xl font-semibold tracking-[-0.03em] text-zinc-900 sm:text-5xl">
        Crop & rotate
      </h1>
      <p className="mt-3 text-lg text-zinc-500">
        Cut out the part you want, straighten a wonky photo, or make it an exact size. It never
        leaves your device.
      </p>
      <div className="mt-10">
        <CropTool />
      </div>
    </section>
  );
}
