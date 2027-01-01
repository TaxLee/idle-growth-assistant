// A plan is written once. Follow-up is a view over known versions of the
// journal, so late receipts, corrections and withdrawals never edit the plan.
export { remapPlan, validatePlan, validatePlanSource } from './planEvidence/validate'
export { freezePlan } from './planEvidence/snapshot'
export {
  followPlan,
  reviewPlans,
  type PlanReview,
  type Deviation,
} from './planEvidence/followup'
export { errorSummary, planAdvice, type Advice } from './planEvidence/advice'
export type { FrozenPlan } from './planEvidence/model'
