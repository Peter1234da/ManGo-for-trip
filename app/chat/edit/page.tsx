import type { Metadata } from "next";
import { ChatEditScreen } from "@/components/mango/screens/ChatEditScreen";

export const metadata: Metadata = { title: "走你！" };

export default function Page() {
  return <ChatEditScreen />;
}
