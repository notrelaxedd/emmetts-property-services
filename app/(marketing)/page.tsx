import { Commercial } from "@/components/sections/commercial";
import { Hero } from "@/components/sections/hero";
import { HowItWorks } from "@/components/sections/how-it-works";
import { QuoteCta } from "@/components/sections/quote-cta";
import { Seasons } from "@/components/sections/seasons";
import { Services } from "@/components/sections/services";
import { SnowHome } from "@/components/sections/snow-home";
import { WhyUs } from "@/components/sections/why-us";
import { GroundLine } from "@/components/site/season-glyphs";
import { getWebsiteConfig } from "@/lib/instant-quote/settings";

// Which home page is live is a setting (/admin/website); saving it there refreshes this page at once.
export const revalidate = 60;
// When the snow page is the home page, its quote card's server actions run on this route.
export const maxDuration = 60;

/**
 * Every section ends in the same place: the free quote form at /quote.
 * Cream, cream (split by the badge's ground line), sage, cream, sage, cream, then the one forest panel to close.
 *
 * In winter the owner can swap this for the snow page (the one at /snow) from /admin/website.
 */
export default async function HomePage() {
  const { homePage } = await getWebsiteConfig();
  if (homePage === "snow") return <SnowHome page="/" />;

  return (
    <>
      <Hero />
      <GroundLine />
      <HowItWorks />
      <Services />
      <Commercial />
      <WhyUs />
      <Seasons />
      <QuoteCta />
    </>
  );
}
