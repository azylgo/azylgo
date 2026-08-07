import { isV118Enabled } from "./v118-feature";

const v118Enabled = isV118Enabled();

export const AZYLGO_RELEASE = v118Enabled ? "v1.20" : "v1.17.5";
export const AZYLGO_RELEASE_DATE = v118Enabled ? "2026-08-07" : "2026-08-06";
