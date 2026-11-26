import type { Metadata } from "next";
import { ChatRedirect } from "@/components/mango/screens/ChatRedirect";

export const metadata: Metadata = { title: "走你！" };

export default function Page() {
  return <ChatRedirect />;
}
