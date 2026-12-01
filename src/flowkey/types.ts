export type ReasoningEffort = "minimal" | "low" | "medium" | "high" | "xhigh";
export type PermissionMode = "ask" | "auto" | "full";
export interface WorkStep {
  id: string;
  type: "search" | "read" | "list" | "command" | "files" | "tool";
  status: "running" | "completed" | "failed" | "declined";
  subject?: string | null;
  command?: string | null;
  output?: string | null;
  exitCode?: number | null;
  files?: {
    path: string;
    type: string;
    movePath?: string | null;
    added?: number;
    removed?: number;
  }[];
}
export type ReplyPart =
  { kind: "text"; id: string; text: string } | { kind: "work"; step: WorkStep };
export interface FileAttachment {
  id: string;
  name: string;
  size: number;
}
export interface Message {
  model?: string;
  error?: string;
  attachmentOrder?: { type: "image" | "file"; id: string }[];
  generatedImages?: GeneratedImage[];
  files?: FileAttachment[];
  role: "user" | "assistant";
  content: string;
  images?: string[];
  status?: string;
  tools?: string[];
  parts?: ReplyPart[];
  diff?: string;
  startedAt?: number;
  finishedAt?: number;
}
export interface Conversation {
  id: string;
  title: string;
  model: string;
  cwd: string;
  threadId?: string;
  updated: number;
  messages: Message[];
  instructions?: string;
  reasoningEffort?: ReasoningEffort;
}
export interface Prompt {
  id: string;
  title: string;
  content: string;
}
export interface Skill {
  id: string;
  description: string;
  enabled: boolean;
  source: unknown;
}
export interface Snapshot {
  activated: boolean;
  models: string[];
  cards?: CardEntry[];
  conversations: Conversation[];
  prompts: Prompt[];
  version: string;
  runtimeVersion: string;
}
export interface CardEntry {
  quota?: string | null;
  image?: number;
  id: string;
  label: string;
  selected: boolean;
}
export interface Usage {
  model: string;
  tasks: number;
  input: number;
  output: number;
  cached: number;
  incomplete: number;
}
export interface FlowEvent {
  image?: GeneratedImage;
  kind: string;
  text?: string;
  id?: string;
  detail?: string;
  operation?: string;
  step?: WorkStep;
}

export interface GeneratedImage {
  id: string;
  status: "running" | "completed" | "failed";
  imageId?: string;
  error?: string;
}
