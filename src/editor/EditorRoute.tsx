import { useLocation } from 'react-router-dom';
import { Editor } from './Editor';

/**
 * EDIT-02. /draw and /mark are the two layers of one editor, not two screens: both routes render this same component, so
 * switching layer keeps the editor (its view, its undo history) and only changes which tools are offered.
 */
export function EditorRoute() {
  const { pathname } = useLocation();
  return <Editor mode={pathname.startsWith('/mark') ? 'mark' : 'draw'} />;
}
