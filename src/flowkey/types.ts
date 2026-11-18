export type ReasoningEffort = "minimal" | "low" | "medium" | "high" | "xhigh";
export type PermissionMode = "ask" | "auto" | "full";
export interface Message {
  role: "user" | "assistant";
  content: string;
  images?: string[];
  status?: string;
  tools?: string[];
  diff?: string;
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
  conversations: Conversation[];
  prompts: Prompt[];
  version: string;
  runtimeVersion: string;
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
  kind: string;
  text?: string;
  id?: string;
  detail?: string;
  operation?: string;
}
