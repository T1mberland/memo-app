import CalendarDay from 'reicon-react/icons/CalendarDay'
import SidebarRight from 'reicon-react/icons/SidebarRight'
import { startResize } from './resize'
import { useStore } from './store'
import { jumpEditorToLine } from './viewRef'

export function Outline() {
  const toggleOutline = useStore((s) => s.toggleOutline)
  const outline = useStore((s) => s.outline)
  const outlineActive = useStore((s) => s.outlineActive)
  const outlineWidth = useStore((s) => s.outlineWidth)
  const setOutlineWidth = useStore((s) => s.setOutlineWidth)

  return (
    <aside className="outline" id="note-outline" aria-label="Outline" style={{ width: outlineWidth }}>
      <div
        className="resizer left"
        onPointerDown={(e) =>
          startResize(e, (x) => setOutlineWidth(Math.min(420, Math.max(160, innerWidth - x))))
        }
      />
      <header className="outline-header">
        <div className="section-label">Outline</div>
        <div className="outline-header-actions">
          <button type="button" className="icon-btn" title="Show calendar" aria-label="Show calendar"
            onClick={useStore.getState().toggleCalendar}><CalendarDay size={17} /></button>
          <button type="button" className="icon-btn" title="Hide outline" aria-label="Hide outline"
            aria-controls="note-outline" aria-expanded={true} onClick={toggleOutline}>
            <SidebarRight size={17} />
          </button>
        </div>
      </header>
      {/* scrolling lives on the inner element: an overflow container would clip
          the resize strip that hangs outside the pane's left edge */}
      <div className="outline-scroll">
        {outline.length === 0 && <p className="outline-empty">No headings</p>}
        {outline.map((h, i) => (
          <div
            key={`${h.line}-${i}`}
            className={`outline-item${h.line === outlineActive ? ' active' : ''}`}
            style={{ paddingLeft: `${10 + (h.level - 1) * 12}px` }}
            title={h.text}
            onClick={() => jumpEditorToLine(h.line)}
          >
            {h.text}
          </div>
        ))}
      </div>
    </aside>
  )
}
