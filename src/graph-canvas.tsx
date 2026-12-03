import { createEffect, createMemo, createSignal, For, onCleanup, onMount, type JSX } from "solid-js"
import { buildEdges, FALLBACK_ROW_HEIGHT, type GraphCommit, type GraphRow } from "./graph.js"
import { laneColor, laneWidth, laneX } from "./graph-theme.js"

const NODE_RADIUS = 3.5
const STROKE = 2

type Measurement = {
  centers: number[]
  height: number
}

function sameCenters(a: number[], b: number[]): boolean {
  return a.length === b.length && a.every((value, index) => Math.abs(value - b[index]) < 0.5)
}

/**
 * Draws the whole graph as one SVG layered over the commit list.
 *
 * Dots sit on the measured centre of each `[data-graph-row]`, and every edge
 * links a commit's dot to its parent's dot, so lanes are continuous curves
 * instead of per-row rails. The SVG is absolutely positioned and ignores pointer
 * events: measuring it can never change a row's height, which would otherwise
 * feed the ResizeObserver back into a layout loop.
 *
 * Rows are re-measured on mount, whenever the row/commit list changes, on row
 * or container resize, and on DOM mutations such as expanding a commit's files.
 * The measured signal only updates when a centre actually moved, so the loop
 * settles after one pass.
 */
export function GraphCanvas(props: {
  rows: () => GraphRow[]
  commits: () => GraphCommit[]
  lanes: () => number
  target: () => HTMLElement | undefined
}): JSX.Element {
  const width = () => laneWidth(props.lanes())
  const fallback = (): Measurement => {
    const count = props.rows().length
    return {
      centers: props.rows().map((_, index) => index * FALLBACK_ROW_HEIGHT + FALLBACK_ROW_HEIGHT / 2),
      height: Math.max(count * FALLBACK_ROW_HEIGHT, FALLBACK_ROW_HEIGHT),
    }
  }
  const [measurement, setMeasurement] = createSignal<Measurement>(fallback())
  const edgeList = createMemo(() =>
    buildEdges(props.rows(), props.commits(), measurement().centers, measurement().height),
  )

  let canvas: HTMLDivElement | undefined
  let resize: ResizeObserver | undefined
  let mutations: MutationObserver | undefined
  let watched: HTMLElement[] = []

  const centerAt = (index: number) =>
    measurement().centers[index] ?? index * FALLBACK_ROW_HEIGHT + FALLBACK_ROW_HEIGHT / 2

  const rowElements = (): HTMLElement[] => {
    const target = props.target()
    if (!target) return []
    return Array.from(target.querySelectorAll<HTMLElement>("[data-graph-row]"))
  }

  const watch = (elements: HTMLElement[]) => {
    if (!resize) return
    if (watched.length === elements.length && watched.every((el, index) => el === elements[index])) return
    for (const element of watched) resize.unobserve(element)
    for (const element of elements) resize.observe(element)
    watched = elements
  }

  const measure = () => {
    // Without ResizeObserver (tests, exotic hosts) keep the synthetic 42px rows.
    if (typeof ResizeObserver === "undefined") return
    const elements = rowElements()
    if (elements.length === 0) return

    const centers = elements.map((element) => element.offsetTop + element.offsetHeight / 2)
    const last = elements[elements.length - 1]
    const height = last.offsetTop + last.offsetHeight
    const current = measurement()
    if (!sameCenters(current.centers, centers) || Math.abs(current.height - height) >= 0.5) {
      setMeasurement({ centers, height })
    }
    watch(elements)
  }

  onMount(() => {
    if (typeof ResizeObserver === "undefined") return
    resize = new ResizeObserver(measure)
    const target = props.target()
    if (target) resize.observe(target)
    measure()

    // Expanding a commit inserts its file list as a sibling, which moves every
    // row below without resizing any of them: only a mutation reveals it.
    if (typeof MutationObserver !== "undefined" && target) {
      mutations = new MutationObserver((records) => {
        if (canvas && records.every((record) => canvas!.contains(record.target))) return
        measure()
      })
      mutations.observe(target, { childList: true, subtree: true })
    }
  })

  createEffect(() => {
    // Track the list so new rows are measured once Solid has written the DOM.
    props.rows()
    props.commits()
    props.lanes()
    measure()
  })

  onCleanup(() => {
    resize?.disconnect()
    mutations?.disconnect()
    watched = []
  })

  return (
    <div
      class="gs-graph"
      ref={(element) => (canvas = element)}
      style={{ width: `${width()}px`, height: `${measurement().height}px` }}
    >
      <svg
        width={width()}
        height={measurement().height}
        viewBox={`0 0 ${width()} ${measurement().height}`}
        aria-hidden="true"
        fill="none"
        stroke-linecap="round"
        stroke-linejoin="round"
      >
        <defs>
          <For each={edgeList()}>
            {(edge) => (
              <linearGradient
                id={`gs-edge-${edge.hash}-${edge.parentLane}`}
                gradientUnits="userSpaceOnUse"
                x1={edge.from.x}
                y1={edge.from.y}
                x2={edge.to.x}
                y2={edge.to.y}
              >
                <stop offset="0%" stop-color={laneColor(edge.lane)} />
                <stop offset="100%" stop-color={laneColor(edge.parentLane)} />
              </linearGradient>
            )}
          </For>
        </defs>
        <For each={edgeList()}>
          {(edge) => (
            <path
              d={edge.d}
              stroke={`url(#gs-edge-${edge.hash}-${edge.parentLane})`}
              stroke-width={STROKE}
            />
          )}
        </For>
        <For each={props.rows()}>
          {(row, index) => (
            <circle
              cx={laneX(row.lane)}
              cy={centerAt(index())}
              r={NODE_RADIUS}
              fill={laneColor(row.lane)}
            />
          )}
        </For>
      </svg>
    </div>
  )
}
