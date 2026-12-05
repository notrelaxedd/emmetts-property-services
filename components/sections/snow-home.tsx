import { loadDoorServices } from "@/components/quote/services-data";
import { Commercial } from "@/components/sections/commercial";
import { HowItWorks } from "@/components/sections/how-it-works";
import { QuoteCta } from "@/components/sections/quote-cta";
import { Seasons } from "@/components/sections/seasons";
import { Services } from "@/components/sections/services";
import { SnowHero } from "@/components/sections/snow-hero";
import { WhyUs } from "@/components/sections/why-us";
import { content } from "@/lib/content";

/**
 * The snow page: the winter hero with the instant quote card, then the same sections as the regular
 * home page with snow removal as the in-season service. Rendered at /snow, and at / when
 * /admin/website has the snow page switched on. `page` is recorded on leads so you can tell which.
 */
export async function SnowHome({ page }: { page: string }) {
  // Every active service, snow included, in the owner's order: these are the buttons on the quote card.
  const services = (await loadDoorServices()).map((s) => ({ slug: s.slug, name: s.name }));
  return (
    <>
      <SnowHero services={services} page={page} />
      <HowItWorks />
      <Services featuredSlug={content.snow.featuredSlug} />
      <Commercial />
      <WhyUs />
      <Seasons />
      <QuoteCta />
    </>
  );
}
