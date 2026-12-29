import { useCallback, useReducer } from 'react';
import { applyEagleSelection, type EagleSelectionGesture } from './eagle-selection';

interface SelectionState {
  selectedAssetIds: string[];
  selectedAssetId: string | null;
  isBatchSelection: boolean;
  selectionMode: boolean;
  assetContextMenu: { x: number; y: number } | null;
  anchorId: string | null;
  // Resolved server-side, but not in the grid yet. Once loaded, normal pruning applies.
  unloaded: ReadonlySet<string>;
}
type Membership = Pick<ReadonlySet<string>, 'has'>;
type Action =
  | { type: 'select'; orderedIds: string[]; id: string; gesture: EagleSelectionGesture }
  | { type: 'all'; ids: string[]; loaded?: Membership }
  | { type: 'clear'; preserveMode: boolean }
  | { type: 'reconcile'; ids: Membership }
  | { type: 'mode'; enabled: boolean }
  | { type: 'menu'; position: SelectionState['assetContextMenu'] };

function reduceSelection(state: SelectionState, action: Action): SelectionState {
  switch (action.type) {
    case 'select': {
      const next = applyEagleSelection({
        orderedIds: action.orderedIds,
        selectedIds: state.selectedAssetIds,
        activeId: state.selectedAssetId,
        anchorId: state.anchorId,
        clickedId: action.id,
        gesture: action.gesture,
      });
      return {
        ...state,
        unloaded: action.gesture === 'toggle' ? state.unloaded : new Set(),
        selectedAssetIds: next.selectedIds,
        selectedAssetId: next.activeId,
        anchorId: next.anchorId,
        isBatchSelection: next.isBatchSelection,
      };
    }
    case 'all':
      return {
        ...state,
        unloaded: new Set(action.loaded ? action.ids.filter((id) => !action.loaded?.has(id)) : []),
        selectedAssetIds: [...action.ids],
        selectedAssetId: action.ids.at(-1) ?? null,
        isBatchSelection: action.ids.length > 0,
        assetContextMenu: null,
        anchorId: action.ids[0] ?? null,
      };
    case 'clear':
      return {
        selectedAssetIds: [],
        selectedAssetId: null,
        isBatchSelection: false,
        selectionMode: action.preserveMode && state.selectionMode,
        assetContextMenu: null,
        anchorId: null,
        unloaded: new Set(),
      };
    case 'mode':
      return { ...state, selectionMode: action.enabled };
    case 'menu':
      return { ...state, assetContextMenu: action.position };
    case 'reconcile': {
      if (!state.selectedAssetIds.length) return state;
      const unloaded = new Set<string>();
      const selectedAssetIds = state.selectedAssetIds.filter((id) => {
        if (action.ids.has(id)) return true;
        if (!state.unloaded.has(id)) return false;
        unloaded.add(id);
        return true;
      });
      if (
        selectedAssetIds.length === state.selectedAssetIds.length &&
        unloaded.size === state.unloaded.size
      )
        return state;
      const selectedAssetId =
        state.selectedAssetId &&
        (action.ids.has(state.selectedAssetId) || unloaded.has(state.selectedAssetId))
          ? state.selectedAssetId
          : null;
      return {
        ...state,
        selectedAssetIds,
        selectedAssetId,
        unloaded,
        isBatchSelection: state.isBatchSelection && selectedAssetIds.length > 0,
        assetContextMenu: selectedAssetIds.length ? state.assetContextMenu : null,
      };
    }
  }
}

/** Owns selection, range anchor and context menu as one workspace interaction. */
export function useEagleSelectionController(
  initial: Partial<
    Pick<
      SelectionState,
      'selectedAssetIds' | 'selectedAssetId' | 'isBatchSelection' | 'selectionMode'
    >
  > = {},
) {
  const [state, dispatch] = useReducer(reduceSelection, initial, (saved): SelectionState => ({
    selectedAssetIds: [...(saved.selectedAssetIds ?? [])],
    selectedAssetId: saved.selectedAssetId ?? null,
    isBatchSelection: saved.isBatchSelection ?? false,
    selectionMode: saved.selectionMode ?? false,
    assetContextMenu: null,
    anchorId: null,
    unloaded: new Set(),
  }));
  const select = useCallback(
    (orderedIds: string[], id: string, gesture: EagleSelectionGesture) =>
      dispatch({ type: 'select', orderedIds, id, gesture }),
    [],
  );
  const selectAll = useCallback(
    (ids: string[], loaded?: Membership) => dispatch({ type: 'all', ids, loaded }),
    [],
  );
  const clear = useCallback(
    (options?: { preserveMode?: boolean }) =>
      dispatch({ type: 'clear', preserveMode: options?.preserveMode === true }),
    [],
  );
  const reconcile = useCallback((ids: Membership) => dispatch({ type: 'reconcile', ids }), []);
  const setSelectionMode = useCallback(
    (enabled: boolean) => dispatch({ type: 'mode', enabled }),
    [],
  );
  const setAssetContextMenu = useCallback(
    (position: SelectionState['assetContextMenu']) => dispatch({ type: 'menu', position }),
    [],
  );
  return { ...state, select, selectAll, clear, reconcile, setSelectionMode, setAssetContextMenu };
}
