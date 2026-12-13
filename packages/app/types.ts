/** Transport-independent app contracts, matching Rust's lossless wire values. */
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
  key?: string | null;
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
export interface DataFinding {
  kind: "null-key" | "duplicate-key" | "null-endpoint" | "missing-endpoint";
  table: string;
  column: string;
  nodeType?: string;
  message: string;
  examples: Value[];
}
export interface Appearance {
  icon: string;
  color: string;
  size: number;
  display: string | null;
  displayTemplate?: string | null;
  subtitleTemplate?: string | null;
  /** Numeric WGS84 columns that place this node type on the Map layout. */
  latitude?: string | null;
  longitude?: string | null;
}
export interface Workspace {
  review?: {
    inventory: Record<string, string>;
    checks: Record<string, string>;
    excluded: string[];
    warnings?: DataFinding[];
  } | null;
  visual?: import("./graph-interactions").VisualSettings;
  workbench?: import("./local-work").LocalWork;
  revision: number;
  mapping: Mapping | null;
  appearance: Record<string, Appearance>;
  settings?: Settings | null;
  query?: string | null;
  queryParameters?: QueryParameters;
  savedQueries?: SavedQuery[];
  layouts?: Partial<Record<"schema" | "explore", import("./layouts").Layout>>;
  etlLink?: {
    version?: number;
    installationId: string;
    projectId: string;
    publicationId: string;
    publishedAt?: string;
    dataRoot: string;
    manifestPath: string;
    follow: boolean;
  };
}
export interface QueryParameter {
  type: "integer" | "number" | "string" | "boolean" | "null" | "json";
  value: string;
}
export type QueryParameters = Record<string, QueryParameter>;
export interface ParameterSpec {
  allowNull?: boolean;
  title: string;
  type: QueryParameter["type"];
  min?: string;
  max?: string;
  minLength?: number;
  maxLength?: number;
}
export interface SavedQuery {
  nodeType?: string | null;
  prompt?: { title: string; fields: Record<string, ParameterSpec> } | null;
  id: string;
  name: string;
  query: string;
  parameters: QueryParameters;
}
export interface ProjectExport {
  format: "dataprobe-project";
  version: 1;
  name: string;
  sourcePath: string;
  workspace: Omit<Workspace, "revision">;
}
export interface ExpansionNode {
  id: string;
  label: string;
  entityId?: string;
}
export interface ExpansionEdge {
  id: string;
  from: string;
  to: string;
  label: string;
  direction: "out" | "in" | "any";
  entityId?: string;
}
export interface ExpansionFilter {
  targetId: string;
  property: string;
  operator:
    | "eq"
    | "ne"
    | "gt"
    | "gte"
    | "lt"
    | "lte"
    | "startsWith"
    | "endsWith"
    | "contains"
    | "isNull"
    | "isNotNull";
  value?: QueryParameter;
}
export interface ExpansionPattern {
  nodes: ExpansionNode[];
  edges: ExpansionEdge[];
  filters: ExpansionFilter[];
  limit: number;
}
export interface CompiledExpansion {
  query: string;
  parameters: QueryParameters;
}
export interface ProjectInfo {
  id: string;
  name: string;
  path: string;
  /** Present in the project list for projects that follow a Bind publication. */
  etlInstallationId?: string;
  etlProjectId?: string;
}
export interface Settings {
  theme: "light" | "dark";
  nodeLimit: number;
  nodeDistance: number;
  /** MiB of vectors the embedding viewer may hold in memory. */
  embeddingBudgetMib: number;
}
/** The basemap the Map layout draws: the bundled world map or a chosen local .pmtiles file. */
export interface MapFile {
  /** The chosen file's path; null means the bundled world map. */
  path: string | null;
  name: string;
  bundled: boolean;
  available: boolean;
  size: number | null;
  /** Milliseconds since the epoch; with size it tells a replaced file apart. */
  modified: number | null;
  error: string | null;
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
  publishedTables?: Table[] | null;
  sampleScope?: string | null;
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
  execution?: {
    query: string;
    parameters: QueryParameters;
    startedAt: string;
    sourceId: string;
    publicationId: string | null;
    scope: string;
  };
  requestId: string;
  fields: Field[];
  rows: Record<string, Value>[];
  graph: Graph;
  truncated: boolean;
  elapsedMs: number;
  totalRows: number;
  /** Rows matching `records`, set once a filtered page has been read. */
  matchedRows?: number;
  /** Original 1-based row numbers of `rows`, set once a filtered page has been read. */
  rowNumbers?: number[];
  /** The Records search, conditions and sort the current page was read with. */
  records?: RecordsQuery;
}
/** Narrows a retained result's rows in Rust before paging. Never reruns Cypher. */
export interface RecordsQuery {
  search: string;
  conditions: {
    field: string;
    operator: "equals" | "contains" | "greater" | "less" | "null";
    value: string;
  }[];
  sort: { field: string; descending: boolean } | null;
}
export interface Provider {
  mode: "Chrome" | "Desktop";
  rpc<T>(request: Record<string, unknown>): Promise<T>;
  chooseSource?(): Promise<string | null>;
  chooseRegistryDirectory?(defaultPath?: string): Promise<string | null>;
  readJsonFile?(): Promise<string | null>;
  /** Reads bytes of the bundled or chosen basemap file; hosts serve no other file this way. */
  readMapRange?(
    offset: number,
    length: number,
    revision: string,
  ): Promise<ArrayBuffer>;
  /** Desktop picks a .pmtiles file with the native dialog; the browser host takes a typed path. */
  chooseMapFile?(): Promise<string | null>;
  saveJsonFile?(name: string, contents: string): Promise<boolean>;
  saveDocument?(name: string, contents: string): Promise<boolean>;
  /** Delivers "Open in Probe" links from Bind: launch-time ones first, then later ones. */
  onLink?(handler: (url: string) => void): void;
}
