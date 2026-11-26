import type { Metadata } from "next";
import { MemoryScreen } from "@/components/mango/screens/MemoryScreen";

export const metadata: Metadata = { title: "走你！" };

export default function Page() {
  return <MemoryScreen />;
}
