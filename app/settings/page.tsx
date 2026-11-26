import type { Metadata } from "next";
import { SettingsScreen } from "@/components/mango/screens/SettingsScreen";

export const metadata: Metadata = { title: "走你！" };

export default function Page() {
  return <SettingsScreen />;
}
