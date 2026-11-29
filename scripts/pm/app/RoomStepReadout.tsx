import type { DeliveryStep } from "./deliveryStep";
import "./room-step-readout.css";

export function RoomStepReadout({ step, replay = false }: {
  step: DeliveryStep;
  replay?: boolean;
}) {
  const { room, number, total, label } = step;
  return (
    <div className="room-step-readout" aria-live="polite" aria-atomic="true">
      <small><i className="room-step-signal" aria-hidden="true" />
        {replay ? "Replay step" : "Current step"} · {room === "ai" ? "AI room" : "Owner room"}
      </small>
      <strong>{label}</strong>
      <span className="room-step-count" aria-label={`Step ${number} of ${total}`}>{String(number).padStart(2, "0")} / {String(total).padStart(2, "0")}</span>
    </div>
  );
}
