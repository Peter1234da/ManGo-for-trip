import type { Metadata } from "next";
import { TripsScreen } from "@/components/mango/screens/TripsScreen";

export const metadata: Metadata = { title: "走你！" };

export default function Page() {
  return <TripsScreen />;
}
