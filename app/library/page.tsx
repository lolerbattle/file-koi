import type { Metadata } from "next";
import ComingSoon from "../coming-soon";

export const metadata: Metadata = { title: "Library" };

export default function Page() {
  return <ComingSoon slug="library" />;
}
