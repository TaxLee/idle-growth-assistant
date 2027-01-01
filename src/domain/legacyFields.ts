import type { Fact } from './model'
import {
  check as requireField,
  object,
  text as requireText,
  list as requireList,
  integer as requireInteger,
  level as requireLevel,
} from './validateFields'

export { requireField }
export function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function fields(value: unknown) {
  object(value)
  return value
}

export function list(value: unknown): unknown[] {
  requireList(value)
  return value
}

export function text(value: unknown) {
  requireText(value, '记录字段')
  return value
}

export function bool(value: unknown) {
  requireField(typeof value === 'boolean', '开关值有误')
  return value
}

export function integer(value: unknown, lower = 0) {
  requireInteger(value, '记录字段', lower)
  return value
}

export function moment(value: unknown) {
  const ms = integer(value, -8_640_000_000_000_000)
  requireField(ms <= 8_640_000_000_000_000, '时间超出范围')
  return ms
}

export function levelText(value: unknown) {
  requireLevel(value)
  return value
}

export function digits(value: unknown, positive = false) {
  const raw = text(value)
  requireField((positive ? /^[1-9]\d*$/ : /^\d+$/).test(raw), '整数须以十进制文字保存')
  return raw
}

export function decode<T>(name: string, read: () => T): T {
  try {
    return read()
  } catch (error) {
    throw new Error(
      name + '记录无效，' + (error instanceof Error ? error.message : '无法解析'),
      { cause: error },
    )
  }
}

// Bound recursion by the parsed wire structure. Never walk an unknown subtree.
export function sameDecoded(input: unknown, decoded: unknown): boolean {
  if (input === decoded) return true
  if (Array.isArray(decoded))
    return (
      Array.isArray(input) &&
      input.length === decoded.length &&
      decoded.every((v, i) => sameDecoded(input[i], v))
    )
  if (!record(input) || !record(decoded)) return false
  for (const key of Object.keys(input))
    if (input[key] !== undefined && !Object.hasOwn(decoded, key)) return false
  return Object.entries(decoded).every(([key, item]) => sameDecoded(input[key], item))
}

// The v14 receipt carries its device's knowledge clock. Identical source
// rows may have been imported later on this device. A shared source permits
// a different first-known time, never a different version or edit window.
export function legacyKnownAt(
  fact: Fact,
  row: Fact,
  index: number,
  known: number | null,
  issued: number,
): boolean {
  if (known !== null && (!Number.isSafeInteger(known) || known < 0 || known > issued))
    return false
  const past = fact.revisions ?? []
  if (
    !Number.isSafeInteger(index) ||
    index < 0 ||
    index > past.length ||
    fact.id !== row.id ||
    fact.source !== row.source
  )
    return false
  if (
    (past[index - 1]?.until ?? 0) > issued ||
    (past[index]?.until ?? Infinity) < issued ||
    (row.editedAt ?? 0) > issued
  )
    return false
  if ((row.firstKnownAt ?? null) === known) return true
  return (
    row.source === 'confirmed_history' ||
    ((row.source === 'txt_import' || row.source === 'csv_import') &&
      !!row.sourceFileId &&
      row.sourceFileId === fact.sourceFileId)
  )
}
