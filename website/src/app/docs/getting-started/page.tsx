import type { Metadata } from "next";
import { DocsView } from "../page";

export const metadata: Metadata = {
  title: "Kezdő lépések",
  description:
    "A Pala böngészőbővítményének és terminálos változatának telepítése, az első bejelentkezés és a gyorsbillentyűk.",
  alternates: {
    canonical: "/docs/getting-started",
  },
};

export default function GettingStartedDocsPage() {
  return <DocsView initialPage="kezdoknek" />;
}
