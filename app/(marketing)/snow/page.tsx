import type { Metadata } from "next";
import { SnowHome } from "@/components/sections/snow-home";
import { content } from "@/lib/content";

export const metadata: Metadata = {
  title: content.snow.seo.title,
  description: content.snow.seo.description,
  alternates: { canonical: "/snow" },
  openGraph: { url: "/snow" },
};

// The service buttons come from Supabase; a minute-old list is fine.
export const revalidate = 60;
// The quote card's server actions run on this route: measuring a property can take a while.
export const maxDuration = 60;

export default function SnowPage() {
  return <SnowHome page="/snow" />;
}
