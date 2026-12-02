import type { Metadata } from "next";
import Combine from "./combine";

export const metadata: Metadata = { title: "Combine" };

export default function Page() {
  return (
    <section className="mx-auto max-w-3xl px-4 py-14 sm:px-6 sm:py-20">
      <h1 className="text-4xl font-semibold tracking-[-0.03em] text-zinc-900 sm:text-5xl">
        Combine files
      </h1>
      <p className="mt-4 text-lg text-zinc-500">
        Put several PDFs or PowerPoint presentations into one file, in the
        order you choose. Everything happens on your device; nothing is
        uploaded.
      </p>
      <div className="mt-10">
        <Combine />
      </div>
    </section>
  );
}
