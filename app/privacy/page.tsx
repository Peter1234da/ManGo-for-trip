import type { Metadata } from "next";
import { LegalScreen } from "@/components/mango/screens/LegalScreen";

export const metadata: Metadata = { title: "隐私政策 · 走你！" };

export default function Page() {
  return <LegalScreen kind="privacy" />;
}
