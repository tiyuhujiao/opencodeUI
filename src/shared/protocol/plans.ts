import type { PlanListSnapshot, PlanPreparation, PlanSourcePreview, PlanSummary } from '../plans';
import type { ActiveRunSnapshot } from './run';

export type PlansListResponseMessage = {
  type: 'plans.list.response';
  requestId: string;
  ok: true;
  payload: { snapshot: PlanListSnapshot };
};

export type PlansSourceResponseMessage = {
  type: 'plans.source.response';
  requestId: string;
  ok: true;
  payload: PlanSourcePreview;
};

export type PlansCreateResponseMessage = {
  type: 'plans.create.response';
  requestId: string;
  ok: true;
  payload: { plan: PlanSummary };
};

export type PlansOpenResponseMessage = {
  type: 'plans.open.response';
  requestId: string;
  ok: true;
  payload: { id: string; path: string };
};

export type PlansPrepareResponseMessage = {
  type: 'plans.prepare.response';
  requestId: string;
  ok: true;
  payload: PlanPreparation;
};

export type PlansExecuteResponseMessage = {
  type: 'plans.execute.response';
  requestId: string;
  ok: true;
  payload: { planId: string; snapshot: ActiveRunSnapshot };
};
