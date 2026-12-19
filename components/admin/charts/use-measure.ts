"use client"

import * as React from "react"

/** The live width of an element, so an SVG chart can be drawn at real pixels (text never scales). */
export function useMeasure<T extends HTMLElement>(fallback: number): [React.RefObject<T>, number] {
  const ref = React.useRef<T>(null)
  const [width, setWidth] = React.useState(fallback)
  React.useEffect(() => {
    const el = ref.current
    if (!el) return
    const read = () => setWidth(Math.max(200, Math.round(el.getBoundingClientRect().width)))
    read()
    const ro = new ResizeObserver(read)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  return [ref, width]
}
