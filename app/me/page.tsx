import type { Metadata } from "next";
import { ProfileScreen } from "@/components/mango/screens/ProfileScreen";

export const metadata: Metadata = { title: "走你！" };

export default function Page() {
  return <ProfileScreen />;
}
