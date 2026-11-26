import type { Metadata } from "next";
import { TodayScreen } from "@/components/mango/screens/TodayScreen";

export const metadata: Metadata = { title: "走你！" };

export default function Page() {
  return <TodayScreen />;
}
