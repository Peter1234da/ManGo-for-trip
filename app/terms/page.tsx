import type { Metadata } from "next";
import { LegalScreen } from "@/components/mango/screens/LegalScreen";

export const metadata: Metadata = { title: "用户协议 · 走你！" };

export default function Page() {
  return <LegalScreen kind="terms" />;
}
