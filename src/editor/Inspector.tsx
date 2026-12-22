/** The inspector's content for each kind of object (EDIT-01): the forms of `components/Dialogs.tsx`, wired to the plan. */
import { AssemblyDialog, DEFAULT_MIX, DistanceDialog, DoorDialog, PeopleDialog, ScenarioDialog, TimeDialog, ZoneDialog, ZoneHazardDialog } from '../components/Dialogs';
import { SPEED_ZONES } from '../constants';
import { addObstacles } from '../draw/model';
import { FurnitureForm } from './FurnitureForm';
import { newCluster, newHotspot, placeDoor, rebuildPlan as rebuild, scalePlan, uid } from '../draw/tools';
import type { Hazard, Plan } from '../types';
import { isFinalExitDoor } from '../utils/exits';
import { doorWallThickness } from '../draw/walls';
import { polygonArea } from '../utils/geo';
import { dropDoorRefs } from './hit';
import type { Dlg, HazardKind } from './types';

export interface InspectorProps {
  dlg: NonNullable<Dlg>;
  plan: Plan;
  close: () => void;
  edit: (fn: (p: Plan) => Plan, label: string, key?: string) => void;
  say: (m: string) => void;
  clearPoly: () => void;
  fitPlan: () => void;
}

export function InspectorContent({ dlg, plan, close, edit, say, clearPoly, fitPlan }: InspectorProps) {
    if (dlg.k === 'door') {
      return (
        <DoorDialog
          title={dlg.exit ? 'Final exit' : 'Door'}
          exit={dlg.exit}
          hint={dlg.exit ? 'This door is in the outer wall, so people who reach it are out of the building.' : undefined}
          onCancel={close}
          onOk={(w, props) => {
            const placed = placeDoor(plan, dlg.segmentId, dlg.at, w);
            const door = placed ? { ...placed, ...props } : null;
            if (!door) say(`That wall is shorter than ${w} m. Choose a narrower door or a longer wall.`);
            else {
              const exit = isFinalExitDoor(door, plan.buildingPerimeterWorld, doorWallThickness(plan, door.wallId));
              edit((p) => rebuild({ ...p, doors: [...p.doors, door] }), exit ? 'Add exit' : 'Add door');
              say(exit ? 'Final exit placed in the outer wall.' : 'Interior door placed. It is a passage, not a way out of the building.');
            }
            close();
          }}
        />
      );
    }
    if (dlg.k === 'doorEdit') {
      const d = plan.doors.find((x) => x.id === dlg.id);
      if (!d) return null;
      return (
        <DoorDialog
          title={d.isExit ? 'Edit final exit' : 'Edit door'}
          exit={d.isExit}
          initialWidth={d.widthM}
          initial={d}
          onCancel={close}
          onDelete={() => {
            edit((p) => rebuild(dropDoorRefs(p, [d.id])), d.isExit ? 'Delete exit' : 'Delete door');
            close();
          }}
          onOk={(w, props) => {
            const mid = { x: (d.startWorld.x + d.endWorld.x) / 2, y: (d.startWorld.y + d.endWorld.y) / 2 };
            const moved = placeDoor(plan, d.wallId, mid, w);
            const keep = { id: d.id, wallId: d.wallId, isExit: d.isExit };
            if (!moved) say('That wall is too short for the new width.');
            else edit((p) => rebuild({ ...p, doors: p.doors.map((x) => (x.id === d.id ? { ...moved, ...keep, ...props } : x)) }), d.isExit ? 'Change exit' : 'Change door');
            close();
          }}
        />
      );
    }
    if (dlg.k === 'areaNew') {
      return (
        <PeopleDialog
          kind="area"
          title="New people area"
          areaM2={dlg.areaM2}
          initialLabel={dlg.label}
          initialPeople={dlg.people}
          onCancel={() => { close(); clearPoly(); }}
          onOk={({ label, people, mix }) => {
            const c = newCluster(plan.clusters.length + 1, dlg.poly, people, mix);
            if (label) c.label = label;
            edit((p) => rebuild({ ...p, clusters: [...p.clusters, c] }), 'Add people area');
            clearPoly();
            close();
          }}
        />
      );
    }
    if (dlg.k === 'areaEdit') {
      const c = plan.clusters.find((x) => x.id === dlg.id);
      if (!c) return null;
      return (
        <PeopleDialog
          kind="area"
          title="Edit people area"
          areaM2={polygonArea(c.polygonWorld)}
          initialLabel={c.label}
          initialPeople={c.people}
          initialMix={c.groupMix ?? DEFAULT_MIX}
          onCancel={close}
          onDelete={() => { edit((p) => ({ ...p, clusters: p.clusters.filter((x) => x.id !== c.id) }), 'Delete people area'); close(); }}
          onOk={({ label, people, mix }) => {
            edit((p) => ({ ...p, clusters: p.clusters.map((x) => (x.id === c.id ? { ...x, label: label || x.label, people, groupMix: mix } : x)) }), 'Change people area');
            close();
          }}
        />
      );
    }
    if (dlg.k === 'hotspotNew') {
      return (
        <PeopleDialog
          kind="hotspot"
          title="New hotspot"
          initialPeople={20}
          onCancel={close}
          onOk={({ label, people, mix, radiusM }) => {
            const h = newHotspot((plan.hotspots ?? []).length + 1, dlg.at, people, radiusM, mix);
            if (label) h.label = label;
            edit((p) => ({ ...p, hotspots: [...(p.hotspots ?? []), h] }), 'Add hotspot');
            close();
          }}
        />
      );
    }
    if (dlg.k === 'hotspotEdit') {
      const h = (plan.hotspots ?? []).find((x) => x.id === dlg.id);
      if (!h) return null;
      return (
        <PeopleDialog
          kind="hotspot"
          title="Edit hotspot"
          initialLabel={h.label}
          initialPeople={h.people}
          initialMix={h.groupMix ?? DEFAULT_MIX}
          initialRadius={h.radiusM}
          onCancel={close}
          onDelete={() => { edit((p) => ({ ...p, hotspots: (p.hotspots ?? []).filter((x) => x.id !== h.id) }), 'Delete hotspot'); close(); }}
          onOk={({ label, people, mix, radiusM }) => {
            edit((p) => ({ ...p, hotspots: (p.hotspots ?? []).map((x) => (x.id === h.id ? { ...x, label: label || x.label, people, groupMix: mix, radiusM } : x)) }), 'Change hotspot');
            close();
          }}
        />
      );
    }
    if (dlg.k === 'hazTime') {
      const existing = dlg.editId ? plan.hazards.find((h) => h.id === dlg.editId) : undefined;
      const titles: Record<HazardKind, string> = { blocked_exit: 'Blocked exit', no_go_zone: 'No-go zone', fire_origin: 'Fire' };
      const helps: Record<HazardKind, string> = {
        blocked_exit: 'The exit stops working at this time. People heading for it turn to another exit; if there is none they are counted as trapped.',
        no_go_zone: 'Nobody can enter the area from this time. Anyone caught inside is counted as a casualty.',
        fire_origin: 'A fast-growing fire starts at this point. Smoke spreads through open space and doors; people route away from it, are slowed by smoke and are overcome if they stay in it too long.',
      };
      return (
        <TimeDialog
          title={titles[dlg.hk]}
          help={helps[dlg.hk]}
          initial={existing?.activeAtSeconds ?? 30}
          onCancel={() => { close(); clearPoly(); }}
          onDelete={existing ? () => { edit((p) => ({ ...p, hazards: p.hazards.filter((h) => h.id !== existing.id) }), `Remove ${titles[dlg.hk].toLowerCase()}`); close(); } : undefined}
          onOk={(t) => {
            if (existing) {
              edit((p) => ({ ...p, hazards: p.hazards.map((h) => (h.id === existing.id ? { ...h, activeAtSeconds: t } : h)) }), `Change ${titles[dlg.hk].toLowerCase()}`);
            } else {
              const hz: Hazard = { id: uid('haz'), kind: dlg.hk, activeAtSeconds: t, doorId: dlg.doorId, polygonWorld: dlg.poly };
              edit((p) => ({ ...p, hazards: [...p.hazards, hz] }), dlg.hk === 'blocked_exit' ? 'Block exit' : `Add ${titles[dlg.hk].toLowerCase()}`);
            }
            clearPoly();
            close();
          }}
        />
      );
    }
    if (dlg.k === 'calibrate') {
      return (
        <DistanceDialog
          measured={dlg.measured}
          onCancel={close}
          onOk={(real) => {
            const f = dlg.factor(real);
            edit((p) => scalePlan(p, f), 'Rescale plan');
            close();
            window.setTimeout(fitPlan, 0);
          }}
        />
      );
    }
    if (dlg.k === 'furniture') {
      return (
        <FurnitureForm
          box={dlg.poly}
          onCancel={close}
          onOk={({ label, pieces, stepOver }) => {
            if (stepOver) {
              // EDIT-16: what people step over is slow floor (the shuffling-along-rows factor), not an obstacle
              edit((p) => ({ ...p, zones: [...(p.zones ?? []), ...pieces.map((poly) => ({ id: uid('slow'), kind: 'seating' as const, label: label || SPEED_ZONES.seating.label, polygonWorld: poly, speedFactor: SPEED_ZONES.seating.factor }))] }), 'Add furniture');
            } else edit((p) => addObstacles(p, pieces, label, () => uid('obstacle')), 'Add furniture');
            close();
          }}
        />
      );
    }
    if (dlg.k === 'assembly') {
      const existing = dlg.editId ? (plan.assemblyAreas ?? []).find((a) => a.id === dlg.editId) : undefined;
      return (
        <AssemblyDialog
          initial={existing}
          onCancel={close}
          onDelete={existing ? () => { edit((p) => ({ ...p, assemblyAreas: (p.assemblyAreas ?? []).filter((a) => a.id !== existing.id) }), 'Delete assembly area'); close(); } : undefined}
          onOk={(label, capacity) => {
            if (existing) edit((p) => ({ ...p, assemblyAreas: (p.assemblyAreas ?? []).map((a) => (a.id === existing.id ? { ...a, label, capacity } : a)) }), 'Change assembly area');
            else if (dlg.poly) edit((p) => ({ ...p, assemblyAreas: [...(p.assemblyAreas ?? []), { id: uid('assembly'), label, polygonWorld: dlg.poly!, capacity }] }), 'Add assembly area');
            close();
          }}
        />
      );
    }
    if (dlg.k === 'zoneNew') {
      return (
        <ZoneDialog
          onCancel={close}
          onOk={(kind, factor) => {
            edit((p) => ({ ...p, zones: [...(p.zones ?? []), { id: uid('slow'), kind, label: SPEED_ZONES[kind].label, polygonWorld: dlg.poly, speedFactor: factor }] }), 'Add slow floor');
            close();
          }}
        />
      );
    }
    if (dlg.k === 'zoneEdit') {
      const z = (plan.zones ?? []).find((x) => x.id === dlg.id);
      if (!z) return null;
      return (
        <ZoneDialog
          initialKind={z.kind}
          initialFactor={z.speedFactor}
          onCancel={close}
          onDelete={() => { edit((p) => ({ ...p, zones: (p.zones ?? []).filter((x) => x.id !== z.id) }), 'Delete slow floor'); close(); }}
          onOk={(kind, factor) => {
            edit((p) => ({ ...p, zones: (p.zones ?? []).map((x) => (x.id === z.id ? { ...x, kind, label: SPEED_ZONES[kind].label, speedFactor: factor } : x)) }), 'Change slow floor');
            close();
          }}
        />
      );
    }
    if (dlg.k === 'scenario') {
      return (
        <ScenarioDialog
          alarmS={plan.alarmTimeSeconds}
          response={plan.response ?? 'typical'}
          knowledge={plan.exitKnowledge}
          exits={plan.doors.filter((d) => d.isExit).length}
          maxTimeS={plan.maxTimeS}
          targetS={plan.targetTimeS}
          targetSource={plan.targetSource}
          onCancel={close}
          onOk={(alarmS, response, exitKnowledge, maxTimeS, target) => { edit((p) => ({ ...p, alarmTimeSeconds: alarmS, response, exitKnowledge, maxTimeS, targetTimeS: target.s, targetSource: target.s ? target.source : undefined }), 'Change alarm and response'); close(); }}
        />
      );
    }
    if (dlg.k === 'zoneHaz') {
      const existing = dlg.editId ? plan.hazards.find((h) => h.id === dlg.editId) : undefined;
      return (
        <ZoneHazardDialog
          initial={existing ? { activeAtSeconds: existing.activeAtSeconds, effect: existing.effect ?? 'lethal', speedFactor: existing.speedFactor ?? 0.5, lethalAfterS: existing.lethalAfterS ?? 0 } : undefined}
          onCancel={close}
          onDelete={existing ? () => { edit((p) => ({ ...p, hazards: p.hazards.filter((h) => h.id !== existing.id) }), 'Delete hazard zone'); close(); } : undefined}
          onOk={(v) => {
            if (existing) edit((p) => ({ ...p, hazards: p.hazards.map((h) => (h.id === existing.id ? { ...h, ...v } : h)) }), 'Change hazard zone');
            else if (dlg.poly) edit((p) => ({ ...p, hazards: [...p.hazards, { id: uid('haz'), kind: 'no_go_zone', polygonWorld: dlg.poly, ...v }] }), 'Add hazard zone');
            close();
          }}
        />
      );
    }
    return null;
}
