import type { Brief, Facts } from "../types";

/** Anything that can turn collected facts into a readable brief. */
export interface BriefWriter {
  name: string;
  write(facts: Facts): Promise<Brief>;
}
