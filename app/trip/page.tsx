import type { Metadata } from "next";
import { CanvasScreen } from "@/components/mango/screens/CanvasScreen";

export const metadata: Metadata = { title: "走你！" };

export default function Page() {
  return <CanvasScreen />;
}
