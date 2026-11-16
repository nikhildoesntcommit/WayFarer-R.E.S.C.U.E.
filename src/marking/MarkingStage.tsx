import { PlanEditor } from '../components/PlanEditor';

/** Shared by scanned and drawn plans: mark exits, clusters and hazards on the plan. */
export function MarkingStage() {
  return <PlanEditor mode="mark" />;
}
