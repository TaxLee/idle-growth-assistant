import type { Observation, SourceFile } from '../domain/history'

/** Origin time stays in the verified ID even if a player corrects the observation time. */
export function detectOverlap(
  existing: Pick<Observation, 'id' | 'sourceFileId'>[],
  incoming: Observation[],
) {
  const groups = new Map<string, string>()
  for (const obs of [...existing, ...incoming]) {
    if (!obs.sourceFileId) continue
    const [, time, fingerprint] = obs.id.split(':')
    const known = groups.get(time)
    if (known && known !== fingerprint) {
      throw new Error(
        '同一时刻在不同来源中的观测内容或行序不一致（' +
          new Date(Number(time)).toISOString() +
          '）。请核对该时刻的全部行，保留一致的顺序后重试。',
      )
    }
    groups.set(time, fingerprint)
  }
}

export function matchedOrigins(sources: SourceFile[]) {
  return sources.flatMap((s) =>
    (s.matches ?? []).map((m) => ({ id: m.observationId, sourceFileId: s.id })),
  )
}
