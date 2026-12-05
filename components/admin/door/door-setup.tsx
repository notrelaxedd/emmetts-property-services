"use client"

import * as React from "react"
import { Plus } from "lucide-react"
import { addDoorService, saveDoorHours, saveDoorService } from "@/app/admin/actions/door-setup"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { useToast } from "@/components/ui/toast"
import type { DoorHours, DoorPrices, DoorSize } from "@/lib/db/types"
import { DOOR_SIZES } from "@/lib/door/pricing"

export type DoorServiceRow = { id: string; name: string; doorEnabled: boolean; prices: DoorPrices }

type PriceText = Record<DoorSize, string>
const toText = (p: DoorPrices): PriceText => ({
  small: p.small?.toString() ?? "",
  medium: p.medium?.toString() ?? "",
  large: p.large?.toString() ?? "",
  xl: p.xl?.toString() ?? "",
})
const NO_PRICES: PriceText = { small: "", medium: "", large: "", xl: "" }

function PriceInputs({ idPrefix, value, onChange }: { idPrefix: string; value: PriceText; onChange: (v: PriceText) => void }) {
  return (
    <div className="grid grid-cols-4 gap-2">
      {DOOR_SIZES.map((s) => (
        <div key={s.key} className="space-y-1">
          <Label htmlFor={`${idPrefix}-${s.key}`} className="text-xs text-ink-muted">
            {s.label}
          </Label>
          <Input
            id={`${idPrefix}-${s.key}`}
            inputMode="decimal"
            placeholder="$"
            autoComplete="off"
            value={value[s.key]}
            onChange={(e) => onChange({ ...value, [s.key]: e.target.value })}
          />
        </div>
      ))}
    </div>
  )
}

function ServiceRow({ row }: { row: DoorServiceRow }) {
  const { toast } = useToast()
  const [pending, startTransition] = React.useTransition()
  const [name, setName] = React.useState(row.name)
  const [prices, setPrices] = React.useState<PriceText>(toText(row.prices))
  const [enabled, setEnabled] = React.useState(row.doorEnabled)
  const start = React.useMemo(() => JSON.stringify([row.name, toText(row.prices), row.doorEnabled]), [row])
  const dirty = JSON.stringify([name, prices, enabled]) !== start

  const save = () =>
    startTransition(async () => {
      const r = await saveDoorService({ id: row.id, name, doorEnabled: enabled, prices })
      if (r.ok) toast({ title: "Saved", description: r.message, variant: "success" })
      else toast({ title: "Couldn't save", description: r.reason, variant: "destructive" })
    })

  return (
    <li className="grid gap-3 py-4 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1.6fr)_auto] lg:items-end">
      <div className="space-y-1">
        <Label htmlFor={`ds-name-${row.id}`} className="text-xs text-ink-muted">
          Service
        </Label>
        <Input id={`ds-name-${row.id}`} value={name} maxLength={80} autoComplete="off" onChange={(e) => setName(e.target.value)} />
      </div>
      <PriceInputs idPrefix={`ds-${row.id}`} value={prices} onChange={setPrices} />
      <div className="flex items-center justify-between gap-4">
        <div className="flex items-center gap-2">
          <Switch id={`ds-on-${row.id}`} checked={enabled} onCheckedChange={setEnabled} />
          <Label htmlFor={`ds-on-${row.id}`} className="text-sm">
            Reps can sell
          </Label>
        </div>
        <Button type="button" onClick={save} disabled={pending || !dirty || !name.trim()}>
          {pending ? "Saving…" : "Save"}
        </Button>
      </div>
    </li>
  )
}

/** Every service with its door prices by lawn size. Each row saves on its own. */
export function DoorServicesEditor({ services }: { services: DoorServiceRow[] }) {
  const { toast } = useToast()
  const [pending, startTransition] = React.useTransition()
  const [name, setName] = React.useState("")
  const [prices, setPrices] = React.useState<PriceText>(NO_PRICES)

  const add = (e: React.FormEvent) => {
    e.preventDefault()
    startTransition(async () => {
      const r = await addDoorService({ name, prices })
      if (r.ok) {
        toast({ title: "Service added", description: r.message, variant: "success" })
        setName("")
        setPrices(NO_PRICES)
      } else toast({ title: "Couldn't add it", description: r.reason, variant: "destructive" })
    })
  }

  return (
    <div>
      <ul className="divide-y divide-ink/10">
        {services.map((s) => (
          <ServiceRow key={s.id} row={s} />
        ))}
      </ul>
      <form onSubmit={add} className="mt-2 grid gap-3 border-t border-ink/20 pt-4 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1.6fr)_auto] lg:items-end">
        <div className="space-y-1">
          <Label htmlFor="ds-new-name" className="text-xs text-ink-muted">
            New service
          </Label>
          <Input id="ds-new-name" value={name} maxLength={80} autoComplete="off" placeholder="Hedge removal" onChange={(e) => setName(e.target.value)} />
        </div>
        <PriceInputs idPrefix="ds-new" value={prices} onChange={setPrices} />
        <Button type="submit" variant="outline" disabled={pending || name.trim().length < 2}>
          <Plus /> {pending ? "Adding…" : "Add a service"}
        </Button>
      </form>
    </div>
  )
}

const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]

/** The hours a rep may start a job in, per weekday, plus slot spacing and how far ahead they can book. */
export function DoorHoursEditor({ hours, slotStep, daysAhead }: { hours: DoorHours; slotStep: number; daysAhead: number }) {
  const { toast } = useToast()
  const [pending, startTransition] = React.useTransition()
  const [days, setDays] = React.useState(() =>
    DAY_NAMES.map((_, i) => {
      const w = hours[String(i)]
      return { open: !!w, start: w?.start ?? "09:00", end: w?.end ?? "17:00" }
    }),
  )
  const [step, setStep] = React.useState(String(slotStep))
  const [ahead, setAhead] = React.useState(String(daysAhead))
  const patch = (i: number, p: Partial<(typeof days)[number]>) => setDays((d) => d.map((x, j) => (j === i ? { ...x, ...p } : x)))

  const save = (e: React.FormEvent) => {
    e.preventDefault()
    startTransition(async () => {
      const r = await saveDoorHours({ days, slotStep: Number(step), daysAhead: Number(ahead) })
      if (r.ok) toast({ title: "Saved", description: r.message, variant: "success" })
      else toast({ title: "Couldn't save", description: r.reason, variant: "destructive" })
    })
  }

  return (
    <form onSubmit={save} className="space-y-4">
      <ul className="space-y-2">
        {DAY_NAMES.map((name, i) => (
          <li key={name} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 sm:grid-cols-[9rem_auto_minmax(0,1fr)]">
            <span className="text-sm font-medium text-ink">{name}</span>
            <div className="flex items-center gap-2">
              <Switch id={`dh-open-${i}`} checked={days[i].open} onCheckedChange={(v) => patch(i, { open: v })} />
              <Label htmlFor={`dh-open-${i}`} className="text-sm">
                {days[i].open ? "Open" : "Closed"}
              </Label>
            </div>
            {days[i].open ? (
              <div className="col-span-2 flex items-center gap-2 sm:col-span-1">
                <Input type="time" aria-label={`${name} first start time`} className="w-32" value={days[i].start} onChange={(e) => patch(i, { start: e.target.value })} />
                <span className="text-sm text-ink-muted">to</span>
                <Input type="time" aria-label={`${name} last start time`} className="w-32" value={days[i].end} onChange={(e) => patch(i, { end: e.target.value })} />
              </div>
            ) : null}
          </li>
        ))}
      </ul>
      <div className="grid gap-3 sm:grid-cols-[12rem_12rem_auto] sm:items-end">
        <div className="space-y-1.5">
          <Label htmlFor="dh-step">Minutes between start times</Label>
          <Input id="dh-step" type="number" inputMode="numeric" min={15} max={240} step={15} value={step} onChange={(e) => setStep(e.target.value)} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="dh-ahead">Days ahead reps can book</Label>
          <Input id="dh-ahead" type="number" inputMode="numeric" min={1} max={120} value={ahead} onChange={(e) => setAhead(e.target.value)} />
        </div>
        <Button type="submit" disabled={pending}>
          {pending ? "Saving…" : "Save hours"}
        </Button>
      </div>
    </form>
  )
}
