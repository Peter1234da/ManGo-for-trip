import type { Metadata } from "next";
import { ShareScreen } from "@/components/mango/screens/ShareScreen";

export const metadata: Metadata = { title: "走你！" };

export default function Page() {
  return <ShareScreen />;
}
