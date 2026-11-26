import type { Metadata } from "next";
import { ConversationsScreen } from "@/components/mango/screens/ConversationsScreen";

export const metadata: Metadata = { title: "走你！" };

export default function Page() {
  return <ConversationsScreen />;
}
