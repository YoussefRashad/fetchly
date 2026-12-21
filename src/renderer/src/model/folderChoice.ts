import type { AddRequest, FolderPreview } from '../../../shared/types';

export type PriorFolder = { dir: string; mode: AddRequest['folderChoice']['mode'] };

type Choice = AddRequest['folderChoice'] & { dir: string; preview: FolderPreview | null };

export function initialFolder(previous?: PriorFolder): Choice {
  return { dir: previous?.dir ?? '', mode: previous?.mode ?? 'suggested', confirmed: false, preview: null };
}

export function receiveFolder(state: Choice, preview: FolderPreview): Choice {
  // Keep an earlier suggestion visible after an uncertain Add. Only Reset accepts a different target.
  if (state.mode === 'manual' || (state.dir && state.dir !== preview.dir)) return { ...state, preview };
  return { ...initialFolder(), dir: preview.dir, preview };
}

export function editFolder(state: Choice, dir: string | null, picked = false): Choice {
  return dir === null ? state : { ...state, dir, mode: 'manual', confirmed: picked };
}

export function resetFolder(state: Choice): Choice {
  return state.preview ? receiveFolder(initialFolder(), state.preview) : initialFolder();
}

/** aria2 expands a dollar followed by an opening brace. Main checks the full path. */
export function unsupportedFolder(dir: string): boolean {
  return dir.includes('${');
}

export function choiceReady(state: Choice, ask: boolean): boolean {
  return !!state.preview && (state.mode === 'manual' || state.dir === state.preview.dir) && !!state.dir.trim() && !unsupportedFolder(state.dir) && (!ask || state.confirmed);
}
