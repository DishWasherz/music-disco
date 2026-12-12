import { navigate } from "./router";

export interface CratePosition {
  entryId: string;
  nextEntryId?: string;
  index: number;
  offset: number;
  scrollTop: number;
  search: string;
}

export function getCratePosition(): CratePosition | undefined {
  return window.history.state?.cratePosition;
}

export function openCrateRecord(releaseId: string, position: CratePosition) {
  window.history.replaceState({ ...window.history.state, cratePosition: position }, "");
  navigate(`/record/${releaseId}`);
  window.history.replaceState({ ...window.history.state, openedFromCrate: true }, "");
}

export function returnToCrate() {
  if (window.history.state?.openedFromCrate) window.history.back();
  else navigate("/crate");
}
