import { DEFAULT_MIX } from '../components/Dialogs';
import { newCluster, rebuildPlan } from '../draw/tools';
import type { Plan } from '../types';
import { defaultPeople } from './corner/model';
import { innerOutline, offsetOutline } from './planBuilder';

/** A scanned room with nobody in it gets a likely number of people over the whole floor, to be changed at the next steps. */
export function withDefaultPeople(plan: Plan): Plan {
  if (plan.clusters.length || plan.hotspots?.length || plan.buildingPerimeterWorld.length < 3) return plan;
  const inner = innerOutline(plan);
  return rebuildPlan({ ...plan, clusters: [{ ...newCluster(1, offsetOutline(inner, -0.45), defaultPeople(inner), DEFAULT_MIX), label: 'People in the room' }] });
}
