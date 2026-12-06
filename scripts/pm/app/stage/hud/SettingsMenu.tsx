import {
  useEffect,
  useLayoutEffect,
  useId,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { Award, Ellipsis, SlidersHorizontal } from "lucide-react";
import { GameToggle } from "../../GameLayer";

export interface SettingsMenuProps {
  tempo?: 0.75 | 1 | 1.5;
  onTempo?: (tempo: 0.75 | 1 | 1.5) => void;
  rank?: boolean;
  onRank?: () => void;
  controls?: ReactNode;
  views?: ReactNode;
  exit?: (open: boolean) => ReactNode;
  detail?: ReactNode;
  showTempo?: boolean;
}

export function SettingsMenu({
  tempo,
  onTempo,
  rank,
  onRank,
  controls,
  views,
  exit,
  detail,
  showTempo = true,
}: SettingsMenuProps) {
  const [open, setOpen] = useState(false);
  const [style, setStyle] = useState<CSSProperties>({});
  const panelId = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!open || !trigger.current) return;
    const box = trigger.current.getBoundingClientRect(),
      computed = getComputedStyle(trigger.current);
    const tokens = Object.fromEntries(
      [
        "--theme-bg",
        "--surface",
        "--surface-soft",
        "--ink",
        "--ink-muted",
        "--accent",
        "--line",
        "--warning-ink",
        "--font-mono",
      ].map((name) => [name, computed.getPropertyValue(name)]),
    );
    setStyle({
      ...tokens,
      top: box.bottom + 8,
      maxHeight: Math.max(100, innerHeight - box.bottom - 20),
      right: Math.max(12, innerWidth - box.right),
    });
    panel.current
      ?.querySelector<HTMLElement>("button:not(:disabled),summary,select")
      ?.focus({ preventScroll: true });
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    const outside = (event: PointerEvent) => {
      if (
        event.target instanceof Node &&
        !panel.current?.contains(event.target) &&
        !trigger.current?.contains(event.target)
      )
        setOpen(false);
    };
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setOpen(false);
        trigger.current?.focus({ preventScroll: true });
      }
    };
    window.addEventListener("resize", close);
    document.addEventListener("fullscreenchange", close);
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("resize", close);
      document.removeEventListener("fullscreenchange", close);
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", key);
    };
  }, [open]);
  return (
    <>
      <button
        ref={trigger}
        type="button"
        className="board-settings-trigger"
        aria-label="More"
        aria-controls={panelId}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <Ellipsis size={19} aria-hidden="true" /> More
      </button>
      {typeof document !== "undefined" &&
        createPortal(
          <div
            id={panelId}
            ref={panel}
            className="board-settings-panel"
            role="dialog"
            aria-label="More"
            style={style}
            hidden={!open}
          >
            {open && <>
              {detail && <div className="run-menu-detail">{detail}</div>}
              <div className="run-menu-views" onClick={event => {
                if (!(event.target instanceof Element) || !event.target.closest("button:not(:disabled)")) return;
                setOpen(false);
                trigger.current?.focus({ preventScroll: true });
              }}>{views}</div>
            </>}
            <details className="run-menu-settings">
              <summary><SlidersHorizontal size={17} /> Settings</summary>
              {showTempo && onTempo && <label className="board-tempo">
                <span>Tempo</span>
                <select
                  aria-label="Tempo"
                  value={tempo}
                  onChange={(event) =>
                    onTempo?.(Number(event.target.value) as 0.75 | 1 | 1.5)
                  }
                >
                  <option value={0.75}>0.75×</option>
                  <option value={1}>1×</option>
                  <option value={1.5}>1.5×</option>
                </select>
              </label>}
              <GameToggle />
              {onRank && <button
                type="button"
                role="switch"
                aria-label="Rank"
                aria-checked={rank}
                onClick={onRank}
              >
                <Award size={17} />
                <span>Rank</span>
              </button>}
              {controls}
            </details>
            {exit?.(open)}
          </div>,
          document.fullscreenElement ?? document.body,
        )}
    </>
  );
}
