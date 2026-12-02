import type { Metadata } from "next";
import Link from "next/link";
import CompressTool from "./CompressTool";

export const metadata: Metadata = { title: "Compress images" };

export default function Page() {
  return (
    <section className="mx-auto max-w-3xl px-4 py-12 sm:px-6 sm:py-16">
      <Link
        href="/image-tools"
        className="text-sm text-zinc-500 underline-offset-4 hover:text-zinc-900 hover:underline"
      >
        ← Image tools
      </Link>
      <h1 className="mt-4 text-4xl font-semibold tracking-[-0.03em] text-zinc-900 sm:text-5xl">
        Compress pictures
      </h1>
      <p className="mt-3 text-lg text-zinc-500">
        Make your pictures smaller without them looking worse. They never
        leave your device.
      </p>
      <div className="mt-10">
        <CompressTool />
      </div>
    </section>
  );
}
