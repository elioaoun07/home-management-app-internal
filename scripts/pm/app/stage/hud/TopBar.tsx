import { useLayoutEffect, useRef } from "react";
import { ArrowUpRight } from "lucide-react";
import { Back } from "../../components";
import { HUD } from "../config";
import { SettingsMenu, type SettingsMenuProps } from "./SettingsMenu";
import type { ReactNode } from "react";
import "../../run-header.css";

export interface TopBarProps extends SettingsMenuProps {
  id: string;
  title: string;
  itemHref?: string;
  roomSwitch?: ReactNode;
  reconnect?: ReactNode;
  owner?: boolean;
}

export function TopBar({ id, title, itemHref, roomSwitch, reconnect, owner, ...settings }: TopBarProps) {
  const ref = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const workshop = ref.current?.closest<HTMLElement>(".board-workshop");
    if (!workshop) return;
    const media = matchMedia(`(max-width: ${HUD.railBelow}px)`);
    const sync = () => { workshop.dataset.narrow = String(media.matches); };
    sync();
    media.addEventListener("change", sync);
    return () => media.removeEventListener("change", sync);
  }, []);
  return (
    <header ref={ref} className={`run-session-header ${owner ? "owner-game-header" : "board-topbar"}`}>
      <Back fallback="/delivery" />
      <div className="run-session-identity">
        {itemHref ? <a className="run-item-button" href={itemHref} aria-label={`Open item ${id}`}>
          {id}<ArrowUpRight size={16} aria-hidden="true" />
        </a> : <span className="run-item-id">{id}</span>}
        <h1 title={title}>{title}</h1>
      </div>
      {roomSwitch}
      <div className="run-header-actions">
        {reconnect}
        <SettingsMenu {...settings} />
      </div>
    </header>
  );
}
