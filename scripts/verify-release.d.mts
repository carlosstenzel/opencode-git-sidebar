export interface NpmViewResult {
  status?: number | null
  stdout?: string
  stderr?: string
}

export function validateTagVersion(tag: string, version: string): string | null

export function isNpmVersionMissing(result?: NpmViewResult): boolean
