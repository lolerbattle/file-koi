import ToolCard from "@/components/ToolCard";
import { BoltIcon, ShieldIcon } from "@/components/icons";
import { tools } from "@/lib/tools";
import HomeDropzone from "./home-dropzone";

export default function Home() {
  return (
    <>
      <section className="relative overflow-hidden">
        {/* Soft blue glow behind the headline */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 -z-10 h-[520px] bg-[radial-gradient(ellipse_60%_55%_at_50%_0%,rgba(99,112,245,0.13),transparent_70%)]"
        />

        <div className="mx-auto max-w-3xl px-4 pb-20 pt-16 text-center sm:px-6 sm:pt-20">
          <span className="inline-flex items-center gap-2 rounded-full border border-zinc-200 bg-white px-3 py-1 text-xs font-medium text-zinc-600">
            <span className="size-1.5 rounded-full bg-accent" />
            Free · no account needed
          </span>

          <h1 className="mt-6 text-5xl font-semibold leading-[1.05] tracking-[-0.04em] text-zinc-900 sm:text-6xl">
            Every file,
            <br />
            <span className="text-accent">the right shape.</span>
          </h1>

          <p className="mx-auto mt-5 max-w-xl text-base leading-relaxed text-zinc-500 sm:text-lg">
            Convert, annotate, shrink and combine your files in one place. Pick
            a file below and we will show you exactly what it can become.
          </p>

          <div className="mx-auto mt-10 max-w-2xl">
            <HomeDropzone />
          </div>

          <ul className="mt-6 flex flex-wrap items-center justify-center gap-x-6 gap-y-2 text-sm text-zinc-500">
            <li className="flex items-center gap-2">
              <ShieldIcon className="size-4" />
              Processed on your device
            </li>
            <li className="flex items-center gap-2">
              <BoltIcon className="size-4" />
              No queue, no waiting room
            </li>
          </ul>
        </div>
      </section>

      <section className="mx-auto max-w-6xl px-4 pb-24 sm:px-6">
        <h2 className="text-2xl font-semibold tracking-tight text-zinc-900">
          Pick a tool
        </h2>
        <p className="mt-2 text-zinc-500">
          Five jobs, one workspace. Start with whichever matches what you are
          holding.
        </p>
        <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {tools.map((tool) => (
            <ToolCard key={tool.slug} tool={tool} />
          ))}
        </div>
      </section>
    </>
  );
}
