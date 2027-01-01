import type { Server } from 'node:http'

interface Publication {
  version: string
  tag: string
  files: Map<string, Buffer>
}
export const appName: string
export const health: string
export function getPort(value?: string): number
export function loadPublication(dir: string): Publication
export function resolveRequest(url: string, publication: Publication): Buffer | undefined
export function preview(root: string, port: number, initial: Publication): Server
