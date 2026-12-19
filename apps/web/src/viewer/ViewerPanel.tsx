import { useId, useState } from 'react'
import type { CaseDetail } from '../api'
import { formatMeasured, formatMm, formatThreshold, openRange } from '../format'
import { HeatmapViewer, type Point3 } from './HeatmapViewer'
import { clearanceToColor } from './heatmap-colors'
import { ViewerErrorBoundary } from './ViewerErrorBoundary'
import { forgetLoaded } from './forget-loaded'
import { useStableFileUrl } from './stable-url'

/** The slider's travel, in millimetres. */
const SLIDER = { min: 0.5, max: 2.0, step: 0.1 }

/** Linear light back to an sRGB channel, for CSS. */
function linearToSrgb(c: number): number {
  const v = c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055
  return Math.round(Math.min(1, Math.max(0, v)) * 255)
}

/** The heatmap scale across the slider's travel, as a CSS gradient. */
function legendGradient(thresholdMm: number): string {
  const steps = 60
  const stops: string[] = []
  for (let i = 0; i < steps; i++) {
    const mm = SLIDER.min + ((i + 0.5) * (SLIDER.max - SLIDER.min)) / steps
    const rgb = clearanceToColor(mm, thresholdMm).map(linearToSrgb).join(' ')
    stops.push(`rgb(${rgb}) ${(i / steps) * 100}% ${((i + 1) / steps) * 100}%`)
  }
  return `linear-gradient(90deg, ${stops.join(', ')})`
}

/** Where a value sits along the slider, as a percentage. */
const along = (mm: number) =>
  `${((mm - SLIDER.min) / (SLIDER.max - SLIDER.min)) * 100}%`

/** The minimum the slider sets, or a fixed one with no slider. */
type ThresholdControl =
  | {
      thresholdMm: number
      previewing: boolean
      onThreshold: (mm: number) => void
      fixedThresholdMm?: undefined
    }
  | {
      /** The minimum the scan was measured against; the slider is hidden. */
      fixedThresholdMm: number
      thresholdMm?: undefined
      previewing?: undefined
      onThreshold?: undefined
    }

/**
 * The scan with its heatmap. With a slider it previews other minimums; with
 * `fixedThresholdMm` it shows the scan as it was measured, for the record.
 */
export function ViewerPanel({
  c,
  onReloadCase,
  className = 'a-draw',
  ...control
}: {
  c: CaseDetail
  onReloadCase: () => Promise<unknown>
  /** The grid area the panel sits in. */
  className?: string
} & ThresholdControl) {
  const fixed = control.fixedThresholdMm !== undefined
  const thresholdMm = control.fixedThresholdMm ?? control.thresholdMm
  const previewing = control.previewing ?? false
  const onThreshold = control.onThreshold
  const sliderId = useId()
  const hintId = useId()
  const headingId = useId()
  const [showOpposing, setShowOpposing] = useState(false)
  // URLs that failed to load; the hooks below refuse to keep them.
  const [failed, setFailed] = useState<{
    heatmap: string | null
    opposing: string | null
  }>({ heatmap: null, opposing: null })
  const heatmapUrl = useStableFileUrl(
    c.heatmapFileId,
    c.heatmapUrl,
    failed.heatmap,
  )
  const opposingUrl = useStableFileUrl(
    c.opposingFileId,
    c.opposingUrl,
    failed.opposing,
  )

  // The pin reads as the hero number does against the recorded minimum, and
  // stays put while the slider previews another.
  const pinText =
    c.minClearanceMm === null
      ? undefined
      : formatMeasured(c.minClearanceMm, openRange(c)?.min ?? c.thresholdMm)

  // Drop the loaders' cached (possibly rejected) entries and refetch the case.
  // The viewer remounts when fresh URLs arrive (the boundary's resetKeys).
  const reload = async () => {
    forgetLoaded({ heatmapUrl, opposingUrl })
    setFailed({ heatmap: heatmapUrl, opposing: opposingUrl })
    await onReloadCase()
  }

  // The same for the opposing arch alone, e.g. once its signed URL has expired.
  const retryOpposing = async () => {
    forgetLoaded({ heatmapUrl: null, opposingUrl })
    setFailed((f) => ({ ...f, opposing: opposingUrl }))
    await onReloadCase()
  }

  return (
    <section className={`${className} viewer-panel`} aria-labelledby={headingId}>
      <div className="sec-h">
        <h2 id={headingId}>Scan</h2>
        <span className="meta">Occlusal view · drag to turn</span>
      </div>
      <div className="drawing">
        {heatmapUrl ? (
          <ViewerErrorBoundary
            onRetry={reload}
            resetKeys={[heatmapUrl, opposingUrl]}
          >
            <HeatmapViewer
              heatmapUrl={heatmapUrl}
              opposingUrl={opposingUrl}
              thresholdMm={thresholdMm}
              minPoint={c.minPoint as Point3 | null}
              showOpposing={showOpposing}
              roi={{ center: c.roi.center as Point3, radius_mm: c.roi.radius_mm }}
              toothFdi={c.toothFdi}
              minClearanceMm={c.minClearanceMm}
              minClearanceText={pinText}
              onRetryOpposing={() => void retryOpposing()}
            />
          </ViewerErrorBoundary>
        ) : (
          <p className="viewer-empty">
            {awaitsQc(c)
              ? 'No heatmap yet — it appears once QC has run.'
              : 'No scan file is stored for this case.'}
          </p>
        )}
      </div>
      <div className="control">
        {fixed ? (
          <div className="control-row">
            <span className="lbl">Threshold used</span>
            <span className="num">{formatMm(thresholdMm)}</span>
          </div>
        ) : (
          <>
            <div className="control-row">
              <label className="lbl" htmlFor={sliderId}>
                Required minimum
              </label>
              <output htmlFor={sliderId} className="num">
                {formatMm(thresholdMm)}
              </output>
            </div>
            <div aria-hidden="true">
              <div className="legend-bar" style={{ background: legendGradient(thresholdMm) }}>
                <span className="legend-below" style={{ width: along(thresholdMm) }} />
              </div>
              <div className="legend-ticks">
                {[0.5, 1, 1.5, 2].map((mm) => (
                  <span key={mm} style={{ left: along(mm) }}>
                    {mm.toFixed(1)}
                  </span>
                ))}
              </div>
            </div>
            <input
              id={sliderId}
              className="range"
              type="range"
              min={SLIDER.min}
              max={SLIDER.max}
              step={SLIDER.step}
              value={thresholdMm}
              aria-describedby={hintId}
              aria-valuetext={formatMm(thresholdMm)}
              onChange={(e) => onThreshold?.(Number(e.target.value))}
            />
            <span className="hint" id={hintId}>
              {sliderHint(heatmapUrl !== null, c.minClearanceMm !== null)}
            </span>
            {previewing && (
              <div className="preview-note" role="status">
                <span>
                  Preview at <b className="num">{formatMm(thresholdMm)}</b>. The recorded
                  result stays at {formatThreshold(c.thresholdMm, c.thresholdRangeMm)}.
                </span>
                <button
                  type="button"
                  className="btn btn--quiet btn--sm"
                  onClick={() => onThreshold?.(c.thresholdMm)}
                >
                  Reset
                </button>
              </div>
            )}
          </>
        )}
        <ul className="legend-key">
          <li>
            <i className="swatch below" /> below the minimum, hatched
          </li>
          <li>
            <i className="swatch margin" /> within 0.15 mm above
          </li>
          <li>
            <i className="swatch clear" /> clear
          </li>
          <li>
            <i className="swatch outside" /> outside ROI
          </li>
        </ul>
        <label className="check-row">
          <input
            type="checkbox"
            checked={showOpposing}
            onChange={(e) => setShowOpposing(e.target.checked)}
            disabled={!opposingUrl}
          />
          Show opposing arch
        </label>
      </div>
    </section>
  )
}

/** What the slider changes: the colours only when a scan is shown. */
function sliderHint(hasScan: boolean, measured: boolean): string {
  if (hasScan) {
    return 'Drag to preview another minimum. The colours, the measurement and the result follow.'
  }
  if (measured) return 'Drag to preview another minimum. The measurement and the result follow.'
  return 'Drag to preview another minimum. Nothing is measured on this case yet.'
}

/** Not measured yet and still on its way through QC. */
function awaitsQc(c: CaseDetail): boolean {
  return (
    c.minClearanceMm === null && (c.status === 'RECEIVED' || c.status === 'QC_RUNNING')
  )
}
