/** EDIT-20. Every keyboard shortcut of the editor, on one sheet (press ? to open it). */
import { Modal } from '../components/Modal';
import type { EditorTool } from './types';

const GENERAL: [string, string][] = [
  ['Ctrl+Z / ⌘Z', 'Undo'], ['Ctrl+Shift+Z, Ctrl+Y', 'Redo'], ['Delete, Backspace', 'Delete what is selected'],
  ['Ctrl+C, Ctrl+V', 'Copy and paste the selection'], ['Ctrl+D', 'Duplicate the selection'], ['Ctrl+A', 'Select everything in this layer'],
  ['Arrow keys', 'Move the selection by one grid step'], ['Shift+arrow keys', 'Move it by ten grid steps'],
  ['Shift+click', 'Add to or take from the selection'], ['Space+drag', 'Pan the view'], ['Escape', 'Stop drawing'], ['?', 'This sheet'],
  ['O', 'The outline: the plan as lists, edited by keyboard'], ['] and [', 'Select the next or previous object (it is read out)'], ['Enter', 'Open the form of what is selected'],
];

export function KeysSheet({ tools, onClose }: { tools: EditorTool[]; onClose: () => void }) {
  return (
    <Modal title="Keyboard shortcuts" onClose={onClose}>
      <div data-testid="keys-sheet">
        <table className="data">
          <caption className="muted" style={{ textAlign: 'left' }}>Tools of this layer</caption>
          <tbody>
            {tools.filter((t) => t.key).map((t) => <tr key={t.id}><th scope="row"><kbd>{t.key!.toUpperCase()}</kbd></th><td>{t.text}</td></tr>)}
          </tbody>
        </table>
        <table className="data" style={{ marginTop: 10 }}>
          <caption className="muted" style={{ textAlign: 'left' }}>Everywhere in the editor</caption>
          <tbody>{GENERAL.map(([k, what]) => <tr key={k}><th scope="row"><kbd>{k}</kbd></th><td>{what}</td></tr>)}</tbody>
        </table>
        <div className="actions"><button className="btn primary" onClick={onClose}>Close</button></div>
      </div>
    </Modal>
  );
}
