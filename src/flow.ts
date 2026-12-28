import type { Text } from "./i18n";
import * as model from "../public/flow-model.js";

export interface Button { id: string; label: string; url?: string }
export type Step = { x: number; y: number } & ({ type: "message"; text: string; buttons: Button[] } | { type: "wait"; hours: number } | { type: "follows" });
export interface Flow { start: { x: number; y: number }; nodes: Record<string, Step>; wires: Record<string, string> }

export const cleanFlow = (input: unknown): Flow | null => model.cleanFlow(input);
export const nextStop = (flow: Flow, id: string, exit: string) => model.nextStop(flow, id, exit);
export const firstMessage = (flow: Flow): Extract<Step, { type: "message" }> | null => model.firstMessage(flow);
export const continuesAlone = (step: Step) => model.exits(step)[0] === "next";
export function flowError(flow: Flow, fromComment: boolean): Text | null {
  return (Object.values(model.problems(flow, { fromComment })).find((problem) => problem.error)?.text as Text) ?? null;
}
