export type JiraUser = {
  key?: string;
  name?: string;
  displayName?: string;
  emailAddress?: string;
  active?: boolean;
  avatarUrls?: Record<string, string>;
};

export type JiraIssueLink = {
  id: string;
  type: {
    id: string;
    name: string;
    inward: string;
    outward: string;
  };
  inwardIssue?: JiraIssueReference;
  outwardIssue?: JiraIssueReference;
};

export type JiraIssueLinkType = {
  id: string;
  name: string;
  inward: string;
  outward: string;
};

export type JiraIssueLinkTypesResponse = {
  issueLinkTypes: JiraIssueLinkType[];
};

export type JiraIssueReference = {
  id?: string;
  key: string;
  fields?: Pick<JiraFields, "summary" | "status" | "issuetype">;
};

export type JiraComponent = {
  id: string;
  name: string;
  description?: string;
};

export type JiraFields = {
  summary?: string;
  description?: string;
  project?: { key?: string; name?: string; id?: string };
  status?: {
    name?: string;
    key?: string;
    id?: string;
    statusCategory?: { id?: number; key?: string; name?: string };
  };
  statuscategorychangedate?: string;
  assignee?: JiraUser | null;
  labels?: string[];
  fixVersions?: { id?: string; name?: string; released?: boolean }[];
  priority?: { name?: string; id?: string } | null;
  issuetype?: { name?: string; id?: string };
  issuelinks?: JiraIssueLink[];
  parent?: JiraIssueReference;
  subtasks?: JiraIssueReference[];
  created?: string;
  updated?: string;
  key?: string;
  [key: string]: unknown;
};

export type JiraIssue = {
  id: string;
  key: string;
  self: string;
  fields: JiraFields;
};

export type JiraTransition = {
  id: string;
  name?: string;
  to?: { name?: string; id?: string; key?: string };
  hasScreen?: boolean;
  idProperty?: string;
};

export type JiraComment = {
  id: string;
  self?: string;
  body: string;
  author?: JiraUser;
  created?: string;
  updated?: string;
};

export type JiraCommentPage = {
  startAt?: number;
  maxResults?: number;
  total?: number;
  comments?: JiraComment[];
  /** Compatibility with older/custom Jira responses used by this project. */
  issues?: JiraComment[];
};

export type JiraSearchResult = {
  startAt: number;
  maxResults: number;
  total: number;
  issues: JiraIssue[];
};

export type JiraProject = {
  key: string;
  name: string;
  id?: string;
};

export type JiraFieldDefinition = {
  id: string;
  name: string;
  custom?: boolean;
  schema?: {
    type?: string;
    system?: string;
    custom?: string;
    customId?: number;
  };
};

export type JiraEditField = {
  name: string;
  required?: boolean;
  operations?: string[];
  schema?: JiraFieldDefinition["schema"];
  allowedValues?: { id?: string; name?: string; subtask?: boolean }[];
};

export type JiraEditMeta = {
  fields: Record<string, JiraEditField>;
};

/** A Jira Fix Version (release version) for a project. */
export type JiraVersion = {
  id: string;
  name: string;
  description?: string;
  released?: boolean;
  /** ISO date string, e.g. "2024-01-01". */
  releaseDate?: string;
  archived?: boolean;
  projectId?: string;
  project?: string;
  self?: string;
};

export type JiraStatus = {
  id: string;
  name: string;
  /** 1 = to do, 4 = in progress, 3/5 = done (Jira statusCategory numeric codes). */
  statusCategory: { id: number; key: string; name: string };
};

/** One issue type with its workflow statuses, in workflow order. */
export type JiraProjectStatus = {
  id: string;
  name: string;
  subtask: boolean;
  /** Workflow states in the order an issue moves through them. */
  statuses: JiraStatus[];
};

export type JiraWorklog = {
  id?: string;
  self?: string;
  author?: JiraUser;
  updateAuthor?: JiraUser;
  comment?: string;
  created?: string;
  updated?: string;
  started?: string;
  timeSpent?: string;
  timeSpentSeconds?: number;
  issueId?: string;
};

export type JiraPermission = {
  id: string;
  name: string;
  description?: string;
  type?: string;
  havePermission: boolean;
};

/** One entry of Jira DC `GET /rest/pat/latest/tokens`. `expiringAt` is missing for tokens that never expire. */
export type JiraPersonalAccessToken = {
  id: number | string;
  name?: string;
  createdAt?: string;
  expiringAt?: string;
};

export type JiraMyPermissions = {
  permissions: Record<string, JiraPermission>;
};

export type JiraCreateMetaField = {
  required: boolean;
  name: string;
  fieldId?: string;
  schema?: {
    type?: string;
    system?: string;
    custom?: string;
    customId?: number;
    items?: string;
  };
  allowedValues?: Array<{
    id: string;
    name?: string;
    value?: string;
    archived?: boolean;
    released?: boolean;
    [key: string]: unknown;
  }>;
  autoCompleteUrl?: string;
  hasDefaultValue?: boolean;
};

export type JiraCreateMetaIssueType = {
  id: string;
  name: string;
  description?: string;
  subtask: boolean;
  iconUrl?: string;
  fields?: Record<string, JiraCreateMetaField>;
};

export type JiraCreateMetaProject = {
  id: string;
  key: string;
  name: string;
  issuetypes: JiraCreateMetaIssueType[];
};

export type JiraCreateMetaResponse = {
  expand?: string;
  projects: JiraCreateMetaProject[];
};

export type JiraCreateMetaIssueTypesResponse = {
  startAt?: number;
  maxResults?: number;
  total?: number;
  isLast?: boolean;
  values: Array<{
    id: string;
    name: string;
    description?: string;
    subtask: boolean;
    iconUrl?: string;
  }>;
};

export type JiraCreateMetaFieldsResponse = {
  startAt?: number;
  maxResults?: number;
  total?: number;
  isLast?: boolean;
  values: JiraCreateMetaField[];
};

export type CreateIssueInput = {
  projectKey: string;
  issueTypeId?: string;
  summary: string;
  description?: string;
  issueType?: string; // backwards compatibility
  assignee?: string | null;
  labels?: string[];
  priority?: string;
  priorityId?: string;
  fields?: Record<string, unknown>;
  idempotencyMarker?: string;
};

export type CreateIssueResult = {
  id: string;
  key: string;
  self: string;
};

export type JiraBoard = {
  id: number;
  name: string;
  type: string;
  self?: string;
  location?: {
    projectId?: number;
    projectKey?: string;
    projectName?: string;
    displayName?: string;
  };
};

export type JiraBoardPage = {
  maxResults: number;
  startAt: number;
  total?: number;
  isLast?: boolean;
  values: JiraBoard[];
};

export type JiraBoardColumnConfig = {
  columns: Array<{
    name: string;
    statuses?: Array<{ id: string; self?: string }>;
    min?: number;
    max?: number;
  }>;
  constraintType?: string;
};

export type JiraBoardConfiguration = {
  id: number;
  name: string;
  type: string;
  self?: string;
  columnConfig: JiraBoardColumnConfig;
  subQuery?: { query?: string };
};

export type JiraIssuePage = JiraSearchResult;

export type BoardSelectionSource = "user_preference" | "environment_default" | "single_board" | "none";

export type JiraBoardOption = {
  id: number;
  name: string;
  type: string;
};

export type BoardOptionsResponse = {
  projectKey: string;
  selectedBoardId: number | null;
  selectionSource: BoardSelectionSource;
  requiresSelection: boolean;
  items: JiraBoardOption[];
};

export type UserBoardPreferenceResponse = {
  projectKey: string;
  board: JiraBoardOption;
  preferenceSaved?: boolean;
  membership?: {
    state: "fresh" | "preparing" | "stale" | "queue_failed";
    jobId: string | null;
  };
};
