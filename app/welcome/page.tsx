import type { Metadata } from "next";
import { WelcomeScreen } from "@/components/mango/screens/WelcomeScreen";

export const metadata: Metadata = { title: "走你！" };

export default function Page() {
  return <WelcomeScreen />;
}
