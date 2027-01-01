import {
  replayReport,
  report,
  type ValidationRequest,
  type ValidationResponse,
} from '../domain/validation'

self.onmessage = ({ data }: MessageEvent<ValidationRequest>) => {
  let response: ValidationResponse
  try {
    const { history, asOf, entries, mode } = data
    response = {
      report:
        mode === 'replay' ? replayReport(history, asOf) : report(history, asOf, entries, mode),
    }
  } catch (error) {
    response = {
      error: error instanceof Error ? error.message : '无法读取或核对预测验证记录。',
    }
  }
  self.postMessage(response)
}
