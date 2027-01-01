import { schedule, type PlanReply, type PlanRequest } from '../domain/planner'

// One request per Worker. The owning view terminates it on any change of plan or slot.
self.onmessage = ({ data: { line, input } }: MessageEvent<PlanRequest>) => {
  let reply: PlanReply
  try {
    reply = { result: schedule(line, input) }
  } catch (error) {
    reply = { error: error instanceof Error ? error.message : '暂时无法计算日程，请检查输入。' }
  }
  self.postMessage(reply)
}
