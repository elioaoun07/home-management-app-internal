import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { Armchair, Footprints, Map, Maximize, Minimize2, RotateCw, X } from "lucide-react";
import { type LocalAct, type LocalAction, type LocalRunView } from "./LocalDelivery";
import { DeliveryWorkshop } from "./DeliveryWorkshop";
import { LocalRunConsole, type Tool } from "./LocalRunConsole";
import { buildTimeline, sceneAt } from "./localRunScene";
import { clock, liveness, type LocalPollHealth } from "./localRunLiveness";
import { useStageClock, type StagingUi } from "./useStageClock";
import { LocalRunReplay } from "./LocalRunReplay";
import { BlackBox } from "./BlackBox";
import { Debrief } from "./Debrief";
import { StagePresence } from "./StagePresence";
import { LocalQuestionCard } from "./LocalChat";
import { TransferRoom } from "./TransferRoom";
import type { LocalActivityEvent } from "./localRunActivityModel";
import { resolveMark, type RoomMark } from "./transferRoomModel";
import { openQuestion } from "./localChatModel";
import { type AttentionItem } from "./localRunAttention";
import {
  attentionActionAllowed,
  localBoardActionAllowed,
} from "./localBoardActions";
import {
  useLocalAttention,
  useRunHealth,
  useAttentionProjection,
} from "./useLocalAttention";
import { useRoute, useWorld } from "./state";
import { cleanStageStreak, cleanShipIncrement } from "./stage/game";
import { zoneEvidence } from "./stage/zoneModel";
import { HUD, ZONE_BY_ID, type ZoneId } from "./stage/config";
import { BoardClock, BoardTelemetry } from "./stage/ClockLeaves";
import type { BoardPlacement } from "./stage/types";
import type { StageTempo, ReplayMode } from "./stage/director";
import type { View } from "./brain/layout";
import "./local-run-game.css";
import { TopBar } from "./stage/hud/TopBar";
import { workPath } from "./model";
import { attemptLabel, displayTitle, newAttemptHref } from "./localRunModel";
import { OwnerWorkspace, RoomSwitch, opensAtOwner, type DeliveryRoom } from "./OwnerWorkspace";
import { LocalStopControl } from "./LocalStopControl";
import { currentOwnerStation, type OwnerStation } from "./ownerStations";
import { currentDeliveryStep } from "./deliveryStep";

export function LocalRunGame({
  run,
  busy,
  act,
  patch,
  poll,
  retry,
}: {
  run: LocalRunView;
  busy: boolean;
  act: LocalAct;
  patch: string | null;
  poll?: LocalPollHealth;
  retry?: () => void;
}) {
  const { world } = useWorld(),
    streak = cleanStageStreak(world.cockpit);
  const history = useRef({ previous: world.cockpit, current: world.cockpit });
  if (history.current.current !== world.cockpit)
    history.current = {
      previous: history.current.current,
      current: world.cockpit,
    };
  const cleanIncrement = cleanShipIncrement(
    history.current.previous,
    history.current.current,
    run,
  );
  const timeline = useMemo(() => buildTimeline(run), [run]);
  const route = useRoute();
  const arrivingFromLibrary = route.query.get("arrival") === "library";
  const itemHref = useMemo(() => {
    let campaign = run.work.campaign;
    if (!campaign) {
      const id = run.work.id.toUpperCase();
      const campaigns = new Set([
        ...world.work.filter(item => item.id.toUpperCase() === id).map(item => item.module),
        ...world.history.filter(entry => entry.workId?.toUpperCase() === id).map(entry => entry.campaign),
      ]);
      if (campaigns.size === 1) campaign = [...campaigns][0];
    }
    return campaign ? `#${workPath({ module: campaign, id: run.work.id }, route.full)}` : undefined;
  }, [run.work.campaign, run.work.id, route.full, world.work, world.history]);
  const [room, setRoom] = useState<DeliveryRoom>(() => !arrivingFromLibrary && opensAtOwner(run) ? "owner" : "ai");
  const [ownerStation, setOwnerStation] = useState<OwnerStation>();
  const [view, setView] = useState<"overview" | "seat">(() => {
    try {
      return localStorage.getItem("pm-local-game-view") === "seat" ? "seat" : "overview";
    } catch {
      return "overview";
    }
  });
  const [visitedSeat, setVisitedSeat] = useState(arrivingFromLibrary || view === "seat");
  const [brainView, setBrainView] = useState<View | null>(arrivingFromLibrary ? "walk" : null);
  const [quiet, setQuiet] = useState(() => {
    try { return localStorage.getItem("pm-room-low-motion") === "true"; }
    catch { return false; }
  });
  const changeQuiet = (value: boolean) => {
    setQuiet(value);
    try { localStorage.setItem("pm-room-low-motion", String(value)); }
    catch { /* Keep the preference for this visit. */ }
  };
  const inRoom = !!brainView || view === "seat";
  const consoleId = useId();
  const [wideReader, setWideReader] = useState(false);
  const [tool, setTool] = useState<Tool>("activity"),
    [consoleOpen, setConsoleOpen] = useState(false),
    [fileFilter, setFileFilter] = useState<string | null>(null);
  const [replayMode, setReplayMode] = useState<ReplayMode>("recap"),
    [replayTime, setReplayTime] = useState<number | null>(null),
    [replayCursor, setReplayCursor] = useState<string | null>(null),
    [replayMark, setReplayMark] = useState<RoomMark | null>(null);
  const [playing, setPlaying] = useState(false),
    [speed, setSpeed] = useState<1 | 4>(1),
    [tempo, setTempo] = useState<StageTempo>(1);
  const [positions, setPositions] = useState<BoardPlacement[]>([]),
    [selectedAttentionId, setSelectedAttentionId] = useState<string>();
  const [staging, setStaging] = useState<StagingUi>({
    zone: null,
    label: "",
    event: null,
    message: null,
    beat: "idle",
    gap: null,
  });
  const stageRef = useRef<HTMLElement>(null),
    panel = useRef<HTMLElement>(null);
  const drawerTrigger = useRef<HTMLElement | null>(null);
  const realHealth = useRunHealth(run, poll);
  const replay = replayTime !== null;
  const cursorMissing = replay && !!replayCursor && (replayMark
    ? !resolveMark(timeline.events, replayMark)
    : !timeline.events.some((event) => event.id === replayCursor));
  const observed = useRef(Date.now());
  if (realHealth.state !== "link-down") observed.current = Date.now();
  const snapshot = useMemo(
    () =>
      sceneAt(
        timeline,
        cursorMissing && timeline.start !== null && replayTime !== null
          ? Math.min(replayTime, timeline.start - 1)
          : replayTime ?? (realHealth.state === "link-down" ? observed.current : Date.now()),
        replayTime === null ? undefined : (replayCursor ?? undefined),
      ),
    [timeline, replayTime, replayCursor, realHealth.state, cursorMissing],
  );
  const health = liveness(
    snapshot.run,
    replayTime ?? Date.now(),
    replayTime === null ? poll : {},
  );
  const ownerRun = replay ? snapshot.run : run;
  const {
    attention: realAttention,
    acknowledge,
    seen,
  } = useLocalAttention(run, realHealth.state);
  const question = openQuestion(run);
  const [railOpen, setRailOpen] = useState(() => {
    if (arrivingFromLibrary) return false;
    if (question) return true;
    const wide = typeof matchMedia !== "undefined" && matchMedia(`(min-width: ${HUD.railCollapseBelow}px)`).matches;
    return wide && realAttention.some(item => item.level === "act" && item.state === "open");
  });
  const attention = useAttentionProjection(
    run,
    snapshot,
    replayTime,
    health.state,
    seen,
    realAttention,
  );
  const zones = useMemo(
    () =>
      zoneEvidence(
        snapshot,
        !inRoom && staging.event && staging.beat !== "idle"
          ? { event: staging.event, stage: staging.beat }
          : null,
        attention,
        cursorMissing,
      ),
    [snapshot, staging.event, staging.beat, attention, inRoom, cursorMissing],
  );
  const step = useMemo(
    () => currentDeliveryStep(ownerRun, zones.currentZone, cursorMissing),
    [ownerRun, zones.currentZone, cursorMissing],
  );
  const replayAttention = useMemo(() => replay ? attention.map((item): AttentionItem =>
    item.action.run === "brief" || item.action.run === "summary"
      ? item
      : { ...item, action: { label: "", run: "none" } },
  ) : attention, [attention, replay]);
  const onRailOpenChange = useCallback((open: boolean) => {
    setRailOpen(open);
    if (open && matchMedia(`(max-width: ${HUD.railBelow}px)`).matches)
      setConsoleOpen(false);
  }, []);
  const openTool = useCallback((next: Tool) => {
    drawerTrigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setTool(next);
    setConsoleOpen(true);
    if (matchMedia(`(max-width: ${HUD.railBelow}px)`).matches)
      setRailOpen(false);
    requestAnimationFrame(() => {
      panel.current?.focus({ preventScroll: true });
    });
  }, []);
  useEffect(() => {
    const close = (event: KeyboardEvent) => {
      if (!consoleOpen || event.key !== "Escape" || event.defaultPrevented) return;
      setConsoleOpen(false);
      drawerTrigger.current?.focus({ preventScroll: true });
    };
    document.addEventListener("keydown", close);
    return () => document.removeEventListener("keydown", close);
  }, [consoleOpen]);
  const action = useCallback(
    (value: LocalAction, evidence?: Record<string, string>) => {
      if (replay || !localBoardActionAllowed(run, busy, value)) return;
      act(value, evidence);
    },
    [act, run, busy, replay],
  );
  const enterRoom = useCallback((next: DeliveryRoom, station?: OwnerStation) => {
    if (next === room && !station) return;
    setConsoleOpen(false);
    setRailOpen(false);
    if (station) {
      setOwnerStation(station);
      setBrainView(null);
    }
    setRoom(next);
  }, [room]);
  const canAct = useCallback(
    (item: AttentionItem) => attentionActionAllowed(run, busy, item),
    [run, busy],
  );
  const onAttention = useCallback(
    (item: AttentionItem, command?: "primary" | "done" | "copy") => {
      if (replay && item.action.run !== "brief" && item.action.run !== "summary") return;
      setSelectedAttentionId(item.id);
      if (command === "done") {
        if (item.kind === "sql") acknowledge(item.id, item.state !== "done");
        return;
      }
      if (command === "copy" || item.action.run === "copy-path") {
        if (item.detail)
          void navigator.clipboard?.writeText(item.detail).catch(() => {});
        return;
      }
      if (item.action.run === "brief") {
        if (!replay) acknowledge(item.id);
        openTool("brief");
      } else if (item.action.run === "summary") {
        if (!replay) acknowledge(item.id);
        setFileFilter(null);
        openTool("activity");
      } else if (item.action.run === "review") enterRoom("owner", "review");
      else if (item.action.run === "cancel") action("cancel");
      else if (item.action.run === "test") enterRoom("owner", "test");
      else if (item.action.href)
        location.hash = item.action.href.replace(/^#/u, "");
      else if (item.action.run === "new-attempt" && run.work.campaign)
        location.hash = `/deliver/${encodeURIComponent(run.work.campaign)}/${encodeURIComponent(run.work.id)}?from=${encodeURIComponent(`/delivery/run/${run.run_id}`)}`;
    },
    [acknowledge, openTool, action, run, replay, enterRoom],
  );
  const onZone = useCallback(
    (zone: ZoneId) => {
      const item = attention.find(
        (entry) => entry.zone === zone && entry.state === "open",
      );
      if (item?.level === "act") setSelectedAttentionId(item.id);
      if (zone === "brief" && !replay) {
        const brief = attention.find(
          (entry) => entry.kind === "plan" && entry.zone === "brief",
        );
        if (brief) acknowledge(brief.id);
      }
      openTool(ZONE_BY_ID[zone].tab);
    },
    [attention, acknowledge, openTool, replay],
  );
  const onReplayRow = useCallback((at: number, id: string | null) => {
    if (cursorMissing) return;
    setReplayTime(at);
    setReplayCursor(id);
    if (replayMark && replayMark.id !== id) setReplayMark(null);
  }, [cursorMissing, replayMark]);
  const seek = useCallback((event: LocalActivityEvent) => {
    setPlaying(false);
    setReplayTime(Date.parse(event.at));
    setReplayCursor(event.id);
    setReplayMark(event);
  }, []);
  const live = useCallback(() => {
    setPlaying(false);
    setReplayTime(null);
    setReplayCursor(null);
    setReplayMark(null);
  }, []);
  const play = () => {
    if (!timeline.events.length) return;
    const finalId = timeline.events.at(-1)?.id;
    if ((!playing || cursorMissing) && (cursorMissing || replayTime === null ||
      (replayTime >= (timeline.end ?? 0) && (!replayCursor || replayCursor === finalId)))) {
      setReplayTime(timeline.start);
      setReplayCursor(timeline.events[0]?.id ?? null);
      setReplayMark(null);
    }
    setPlaying(cursorMissing || !playing);
  };
  const toggleView = () => {
    const next = view === "seat" ? "overview" : "seat";
    setPlaying(false);
    setView(next);
    if (next === "seat") {
      setVisitedSeat(true);
      setConsoleOpen(false);
      setRailOpen(false);
    }
    try {
      localStorage.setItem("pm-local-game-view", next);
    } catch {
      // The choice still applies to the current run.
    }
  };
  const explore = () => {
    setVisitedSeat(true);
    setBrainView("walk");
    setConsoleOpen(false);
    setRailOpen(false);
  };
  const showBoard = () => {
    setBrainView(null);
    setView("overview");
    try { localStorage.setItem("pm-local-game-view", "overview"); } catch { /* optional preference */ }
  };
  const visitStep = () => {
    if (!step || step.room === room) return;
    setOwnerStation(undefined);
    showBoard();
    enterRoom(step.room);
    requestAnimationFrame(() => stageRef.current?.querySelector<HTMLButtonElement>(
      '.delivery-room-switch [aria-pressed="true"]',
    )?.focus({ preventScroll: true }));
  };
  const ask = realAttention.find((item) => item.kind === "question" && item.state === "open");
  const test = !replay ? realAttention.find((item) => item.kind === "test" && item.action.href) : undefined;
  const nextAttempt = !replay && newAttemptHref(run);
  const onEnd = useCallback(() => setPlaying(false), []);
  useStageClock(stageRef, {
    timeline,
    snapshot,
    currentZone: step?.room === "ai" ? step.id : null,
    cursorMissing,
    state: health.state,
    time: replayTime,
    playing: playing && !cursorMissing,
    speed,
    tempo,
    replayMode,
    streak,
    cleanIncrement,
    attention,
    onReplayRow,
    onEnd,
    onStage: setStaging,
    onPlacements: setPositions,
  }, room === "owner" && !brainView ? "owner" : inRoom ? "seat" : "overview");
  const theater = () => {
    if (document.fullscreenElement)
      void document.exitFullscreen().catch(() => {});
    else void stageRef.current?.closest(".board-game")?.requestFullscreen?.().catch(() => {});
  };
  const roomSwitch = <RoomSwitch room={room} onChange={enterRoom} />;
  const stopControl = (open: boolean) => <LocalStopControl open={open} run={run} busy={busy || realHealth.state === "link-down"} act={action}
    liveness={realHealth.state} readOnly={!!replay} />;
  const clockReadout = <BoardClock scene={snapshot} timeline={timeline} replayTime={replayTime} poll={poll} />;
  const reconnect = realHealth.state === "link-down" && retry &&
    <button type="button" className="run-reconnect" onClick={retry} aria-label="Reconnect" title="Reconnect">
      <RotateCw size={17} /><span>Reconnect</span>
    </button>;
  const viewControls = <>
    {!brainView && <button type="button" onClick={explore}><Footprints size={17} />Explore 3D</button>}
    {room === "ai" && !brainView && <button type="button" onClick={toggleView}>
      {view === "seat" ? <Map size={17} /> : <Armchair size={17} />}
      {view === "seat" ? "Overview" : "Take seat"}
    </button>}
    <button type="button" onClick={theater}><Maximize size={17} />Theater</button>
    {replay && <button type="button" onClick={live}><RotateCw size={17} />Return live</button>}
  </>;
  const presence = <StagePresence run={run} state={realHealth.state} caption={realHealth.caption}
    elapsed={snapshot.elapsed === null ? "?" : clock(snapshot.elapsed)} stageRef={stageRef}
    replay={replay} attention={realAttention} settingsOnly />;
  if (room === "owner" && !brainView) {
    return <div className="run-game board-game owner-game" data-phase={run.phase}
      data-low-motion={quiet} data-liveness={replay ? health.state : realHealth.state}>
      <section ref={stageRef} className="owner-game-frame" aria-label="Owner room">
        <TopBar owner id={run.work.id} itemHref={itemHref} title={displayTitle(run)}
          roomSwitch={roomSwitch} reconnect={reconnect} views={viewControls} exit={stopControl} controls={presence}
          detail={<>{attemptLabel(run) && <span>{attemptLabel(run)}</span>}<span className="run-menu-clock">{clockReadout}</span></>} />
        <OwnerWorkspace run={ownerRun} busy={busy || realHealth.state === "link-down"} act={action}
          patch={replay ? null : patch} readOnly={replay} step={step} onVisitStep={visitStep}
          initialStation={ownerStation} onStationChange={setOwnerStation} />
      </section>
    </div>;
  }
  return (
    <div className="run-game board-game" data-phase={run.phase} data-low-motion={quiet}>
      <DeliveryWorkshop
        stageRef={stageRef}
        step={step}
        onVisitStep={visitStep}
        cursorMissing={cursorMissing}
        roomSwitch={roomSwitch}
        positions={positions}
        staging={staging}
        railOpen={railOpen}
        seated={inRoom}
        seat={visitedSeat && <TransferRoom
          active={inRoom}
          step={step}
          brain={brainView ? { view: brainView, onView: setBrainView, onBoard: showBoard, blocked: consoleOpen,
            floor: room, onFloor: enterRoom, quiet, onQuietChange: changeQuiet } : undefined}
          owner={{ run: ownerRun, busy: busy || realHealth.state === "link-down", act: action, patch: replay ? null : patch,
            station: ownerStation, onStation: id => setOwnerStation(id === currentOwnerStation(ownerRun) ? undefined : id) }}
          timeline={timeline}
          scene={snapshot}
          health={health}
          liveHealth={realHealth}
          replay={replay}
          cursorMissing={cursorMissing}
          playing={playing && !cursorMissing}
          zones={zones}
          question={!!ask}
          onLive={live}
          onSeek={seek}
          onChanges={() => openTool("changes")}
          onTransportKey={(key) => key === " " ? play() : live()}
          onQuestion={() => {
            live();
            setConsoleOpen(false);
            setRailOpen(true);
            setSelectedAttentionId(ask?.id);
          }}
          testSteps={test && <button className="primary room-test-link" onClick={() => enterRoom("owner", "test")}>Test steps</button>}
        />}
        onZone={onZone}
        snapshot={snapshot}
        timeline={timeline}
        state={health.state}
        caption={health.caption}
        replay={replayTime !== null}
        streak={streak}
        zones={zones}
        attention={replayAttention}
        tempo={tempo}
        onTempo={setTempo}
        stagedMessage={staging.message}
        stageZone={staging.zone}
        onAttention={onAttention}
        canAct={canAct}
        selectedAttentionId={selectedAttentionId}
        onRailOpenChange={onRailOpenChange}
        suppressRailAutoOpen={inRoom || (consoleOpen && typeof matchMedia !== "undefined" && matchMedia(`(max-width: ${HUD.railBelow}px)`).matches)}
        clock={clockReadout}
        telemetry={
          <BoardTelemetry
            scene={snapshot}
            timeline={timeline}
            replayTime={replayTime}
            frozen={health.state === "link-down"}
          />
        }
        ownerStep={step?.room === "owner" && room !== "owner" && <button type="button" className="secondary" onClick={visitStep}>
          Open {step.label}
        </button>}
        onOpenTool={next => {
          if (consoleOpen && next === tool) setConsoleOpen(false);
          else openTool(next);
        }}
        activeTool={consoleOpen ? tool : undefined}
        dockControls={<LocalRunReplay timeline={timeline} time={replayTime} cursor={replayCursor}
          onCursor={(id) => { setReplayCursor(id); setReplayMark(null); }} replayMode={replayMode} gap={staging.gap} tempo={tempo} onTempo={setTempo}
          onMode={value => { setPlaying(false); setReplayMode(value); }}
          onTime={time => { setPlaying(false); setReplayTime(time); }}
          playing={playing && !cursorMissing} onPlay={play} speed={speed} onSpeed={setSpeed}
          onLive={live} />}
        itemHref={itemHref}
        settingsControls={presence}
        theaterControl={viewControls}
        exitControl={stopControl}
        reconnect={reconnect}
        actions={!replay && (run.activeCommand
          ? <span role="status">{run.activeCommand} in progress…</span>
          : nextAttempt && <a className="primary" href={nextAttempt}>New attempt</a>)}
        question={!replay && question && <LocalQuestionCard key={question.id} runId={run.run_id} question={question} />}
        failure={
          snapshot.run.error || snapshot.run.failure || snapshot.run.interrupted ? (
            <BlackBox run={snapshot.run} hideAttempt />
          ) : null
        }
        debrief={
          snapshot.run.pushed || (snapshot.phase === "shipped" && !!snapshot.run.merge && !snapshot.run.applied) ? (
            <Debrief run={snapshot.run} timeline={timeline} scene={snapshot} />
          ) : null
        }
      >
      <details
        className="board-console-drawer"
        data-expanded={wideReader}
        open={consoleOpen}
        onToggle={(event) => setConsoleOpen(event.currentTarget.open)}
      >
        <summary aria-label="Close details" title="Close details" onClick={() => drawerTrigger.current?.focus({ preventScroll: true })}>
          <X size={16} />Close
        </summary>
        {consoleOpen && <button type="button" className="board-expand-reader" aria-pressed={wideReader}
          aria-label={wideReader ? "Reduce details" : "Expand details"} title={wideReader ? "Reduce details" : "Expand details"}
          onClick={() => setWideReader(!wideReader)}>
          {wideReader ? <Minimize2 size={16} /> : <Maximize size={16} />}{wideReader ? "Reduce" : "Expand"}
        </button>}
        {consoleOpen && <LocalRunConsole
          id={consoleId}
          run={run}
          snapshot={snapshot}
          timeline={timeline}
          replay={replayTime !== null}
          patch={patch}
          tool={tool}
          setTool={setTool}
          panel={panel}
          busy={busy}
          act={action}
          fileFilter={fileFilter}
          selectedAttentionId={selectedAttentionId}
          setFileFilter={setFileFilter}
        />}
      </details>
      </DeliveryWorkshop>
    </div>
  );
}
