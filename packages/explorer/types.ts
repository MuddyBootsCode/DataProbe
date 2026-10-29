/** Transport-independent explorer contracts, matching Rust's lossless wire values. */
export type Value =
  null | boolean | number | string | Value[] | { [key: string]: Value };
export interface Field {
  name: string;
  dataType: string;
  nullable: boolean;
  children: Field[];
}
export interface Table {
  name: string;
  path: string;
  version: number;
  rows: number | null;
  fields: Field[];
}
export interface NodeMapping {
  label: string;
  table: string;
  key: string;
  display: string | null;
}
export interface EdgeMapping {
  label: string;
  table: string;
  key: string;
  source: string;
  target: string;
  sourceType: string;
  targetType: string;
}
export interface Mapping {
  version: number;
  nodes: NodeMapping[];
  edges: EdgeMapping[];
}
export interface Appearance {
  icon: string;
  color: string;
  size: number;
  display: string | null;
}
export interface Workspace {
  revision: number;
  mapping: Mapping | null;
  appearance: Record<string, Appearance>;
  settings?: Settings | null;
  query?: string | null;
  layouts?: Partial<Record<"schema" | "explore", import("./layouts").Layout>>;
}
export interface ProjectInfo {
  id: string;
  name: string;
  path: string;
}
export interface Settings {
  theme: "light" | "dark";
  nodeLimit: number;
}
export interface Source {
  sessionId: string;
  sourceId: string;
  name: string;
  path: string;
  tables: Table[];
  mapping: Mapping | null;
  workspace: Workspace;
  diagnostic: string | null;
  project?: ProjectInfo | null;
}
export interface Entity {
  id: string;
  label: string;
  table: string;
  key: Value;
  properties: Record<string, Value>;
  source: string | null;
  target: string | null;
  schemaCount?: number;
}
export interface Graph {
  nodes: Entity[];
  edges: Entity[];
  truncated: boolean;
}
export interface QueryResult {
  requestId: string;
  fields: Field[];
  rows: Record<string, Value>[];
  graph: Graph;
  truncated: boolean;
  elapsedMs: number;
  totalRows: number;
}
export interface Provider {
  mode: "Chrome" | "Desktop";
  rpc<T>(request: Record<string, unknown>): Promise<T>;
  chooseSource?(): Promise<string | null>;
}
