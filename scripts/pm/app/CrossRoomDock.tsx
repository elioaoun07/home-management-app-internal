import { useId, useLayoutEffect, useRef } from "react";
import { ArrowUpRight } from "lucide-react";
import type { DeliveryStep } from "./deliveryStep";
import { paintCourier } from "./stage/courierArt";
import { resolveStagePalette } from "./stage/palette";
import "./cross-room-dock.css";

export function CrossRoomDock({ step, replay = false, onTravel }: {
  step: DeliveryStep;
  replay?: boolean;
  onTravel: () => void;
}) {
  const deck = useRef<HTMLCanvasElement>(null);
  const ship = useRef<HTMLCanvasElement>(null);
  const replayLabel = useId();
  const room = step.room === "owner" ? "Owner room" : "AI room";
  const destination = `Go to ${room}, ${step.label}, step ${step.number} of ${step.total}`;
  useLayoutEffect(() => {
    const apron = deck.current, aircraft = ship.current;
    if (!apron || !aircraft) return;
    const paint = () => {
      const palette = resolveStagePalette(apron.parentElement!);
      paintCourier(apron, aircraft, palette, step.room === "owner" ? palette.warn : palette.emissive);
    };
    paint();
    const theme = new MutationObserver(paint);
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    return () => theme.disconnect();
  }, [step.room]);
  return (
    <button type="button" className="cross-room-dock" data-room={step.room} data-step={step.id}
      data-replay={replay} onClick={onTravel} aria-label={destination}
      aria-describedby={replay ? replayLabel : undefined} title={destination}>
      <span className="courier-model" aria-hidden="true">
        <canvas className="courier-apron" ref={deck} />
        <canvas className="courier-aircraft" ref={ship} />
      </span>
      <span className="courier-marquee" aria-live="polite" aria-atomic="true">
        <span className="courier-index">
          <b className="courier-deck-number">{String(step.number).padStart(2, "0")}</b>
          {replay && <small id={replayLabel}>Replay</small>}
        </span>
        <span className="courier-destination">
          <small>{room}</small>
          <strong>{step.label}</strong>
        </span>
        <ArrowUpRight size={12} aria-hidden="true" />
      </span>
    </button>
  );
}
