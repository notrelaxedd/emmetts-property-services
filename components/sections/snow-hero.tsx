import type { CSSProperties } from "react";
import { Check } from "lucide-react";
import { InstantQuote, type InstantQuoteService } from "@/components/instant-quote/instant-quote";
import { SnowScene, Snowfall } from "@/components/sections/snow-scene";
import { CallLink } from "@/components/site/call-link";
import { Headline } from "@/components/site/headline";
import { Eyebrow } from "@/components/site/section-heading";
import { content } from "@/lib/content";

const delay = (ms: number) => ({ "--d": `${ms}ms` }) as CSSProperties;

/**
 * The snow page's opening: a winter night in the badge's forest green, snow coming down, a plow
 * working the street along the bottom. The one thing to do here is the quote card: type an address,
 * watch the globe drop onto your roof, get a price. On phones the card comes right after the headline.
 */
export function SnowHero({ services, page }: { services: InstantQuoteService[]; page: string }) {
  const { snow } = content;

  return (
    <section
      aria-labelledby="hero-title"
      className="on-dark relative isolate overflow-hidden bg-[linear-gradient(180deg,#081a11_0%,#0E2C1C_55%,#143a26_100%)] pb-56 pt-10 text-cream sm:pb-64 md:pt-16"
    >
      <Snowfall className="-z-10" />
      <SnowScene className="-z-10" />

      <div className="container grid items-start gap-y-10 lg:grid-cols-12 lg:gap-x-12">
        <div className="lg:col-span-6 lg:pt-10">
          <div className="hero-fade" style={delay(0)}>
            <Eyebrow align="start" className="text-cream/80">
              <span className="max-sm:sr-only">
                {snow.kicker.name} <span aria-hidden="true">&middot;&nbsp;</span>
              </span>
              {snow.kicker.place}
            </Eyebrow>
          </div>

          <Headline as="h1" id="hero-title" size="hero" lines={snow.headline} animated className="mt-5 text-cream md:mt-6" />

          <p className="hero-fade mt-6 max-w-[32rem] text-[1.0625rem] leading-relaxed text-cream/85 sm:text-lead" style={delay(420)}>
            {snow.body}
          </p>

          <ul className="hero-fade mt-7 hidden flex-col gap-2 text-[0.9375rem] text-cream/85 sm:flex" style={delay(520)} aria-label={snow.trustLabel}>
            {snow.trust.map((item) => (
              <li key={item} className="flex items-center gap-2">
                <Check className="size-4 shrink-0 text-grass-light" strokeWidth={2} aria-hidden="true" />
                {item}
              </li>
            ))}
          </ul>

          <div className="hero-fade hidden lg:block" style={delay(620)}>
            <CallLink prompt={content.cta.callAlt} tone="dark" className="mt-4" />
          </div>
        </div>

        <div id="quote" className="hero-fade scroll-mt-28 lg:col-span-6" style={delay(300)}>
          {/* The card is its own light surface: inside it the page's usual forest focus ring applies. */}
          <div className="on-light mx-auto w-full max-w-[34rem] lg:ml-auto lg:mr-0">
            <InstantQuote services={services} defaultServices={[snow.featuredSlug]} page={page} />
          </div>
        </div>
      </div>
    </section>
  );
}
