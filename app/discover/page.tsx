import type { Metadata } from "next";
import { DiscoverScreen } from "@/components/mango/screens/DiscoverScreen";

export const metadata: Metadata = { title: "走你！" };

export default function Page() {
  return <DiscoverScreen />;
}
