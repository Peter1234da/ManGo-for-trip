import type { Metadata } from 'next';
import { LibraryScreen } from '@/components/mango/screens/LibraryScreen';
export const metadata: Metadata = { title: "走你！" };
export default function Page(){ return <LibraryScreen/>; }
