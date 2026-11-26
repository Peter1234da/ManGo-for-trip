import { Suspense } from "react";
import type { Metadata } from "next";
import { PlaceScreen } from "@/components/mango/screens/PlaceScreen";

export const metadata: Metadata = { title: "走你！" };

export default function Page() {
  return <Suspense fallback={<main>正在读取地点…</main>}><PlaceScreen /></Suspense>;
}
