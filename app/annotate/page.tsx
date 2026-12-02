import type { Metadata } from "next";
import AnnotateTool from "./AnnotateTool";

export const metadata: Metadata = { title: "Annotate" };

export default function Page() {
  return (
    <section className="mx-auto max-w-7xl px-2 py-4 sm:px-4">
      <AnnotateTool />
    </section>
  );
}
