import type { Metadata } from "next";
import { LoginScreen } from "@/components/mango/screens/LoginScreen";

export const metadata: Metadata = { title: "走你！" };

export default function Page() {
  return <LoginScreen />;
}
