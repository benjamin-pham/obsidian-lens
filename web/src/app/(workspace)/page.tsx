import type { Metadata } from "next";
import { EmptyTabState } from "@/components/layout/empty-tab-state";

export const metadata: Metadata = {
  title: "Brainspace",
  description: "Obsidian Knowledge Base",
};

export default function HomePage() {
  return <EmptyTabState />;
}
