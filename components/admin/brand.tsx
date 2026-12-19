import Link from "next/link"

/** Console lockup: the badge in green beside the wordmark. Links to the dashboard (not the marketing site). */
export function AdminBrand() {
  return (
    <Link href="/admin" className="flex items-center gap-2.5" aria-label="Owner console home">
      <span className="console-mark h-10" aria-hidden="true" />
      <span className="flex flex-col leading-none">
        <span className="font-heading text-[1.3125rem] font-black uppercase leading-none tracking-[0.02em] text-ink">Emmett&rsquo;s</span>
        <span className="mt-1 font-heading text-[0.5625rem] font-bold uppercase leading-none tracking-[0.2em] text-brand-green-dark">
          Property Services
        </span>
      </span>
    </Link>
  )
}
