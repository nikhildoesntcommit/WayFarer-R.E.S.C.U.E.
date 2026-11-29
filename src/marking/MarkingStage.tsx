import { Editor } from '../editor/Editor';

/** Shared by scanned and drawn plans: mark exits, clusters and hazards on the plan. */
export function MarkingStage() {
  return <Editor mode="mark" />;
}
