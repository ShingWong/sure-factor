// SPDX-License-Identifier: MIT
/**
 * Dependency-free source of the host-address validator inlined into generated
 * client modules. Keep this code equivalent to src/host-address.ts; the shared
 * parity corpus tests compare both implementations on the same inputs.
 */
export const HOST_ADDRESS_RUNTIME_SOURCE = String.raw`export type HostAddressFamily = 'ipv4' | 'ipv6' | 'hostname'

export interface HostAddressOptions {
  allow?: HostAddressFamily[]
  allowSingleLabel?: boolean
  allowBrackets?: boolean
  allowPort?: boolean
  normalizeOutput?: 'none' | 'canonical'
  maxLength?: number
}

export type HostAddressErrorCode =
  | 'EMPTY'
  | 'TOO_LONG'
  | 'SCHEME_NOT_ALLOWED'
  | 'WHITESPACE_NOT_ALLOWED'
  | 'USERINFO_NOT_ALLOWED'
  | 'PATH_NOT_ALLOWED'
  | 'INVALID_BRACKETS'
  | 'PORT_NOT_ALLOWED'
  | 'INVALID_PORT'
  | 'FAMILY_NOT_ALLOWED'
  | 'INVALID_IPV4'
  | 'INVALID_IPV6'
  | 'INVALID_HOSTNAME'

export type HostAddressResult =
  | { ok: true; value: string; family: HostAddressFamily }
  | { ok: false; code: HostAddressErrorCode }

const HOST_ADDRESS_FAMILIES: readonly HostAddressFamily[] = ['ipv4', 'ipv6', 'hostname']
const HOST_ADDRESS_MAX_LENGTH = 253
const HOST_ADDRESS_IPV6_MAX_LENGTH = 45

interface _NormalizedHostAddressOptions {
  allow: HostAddressFamily[]
  allowSingleLabel: boolean
  allowBrackets: boolean
  allowPort: boolean
  normalizeOutput: 'none' | 'canonical'
  maxLength: number | undefined
}

function _normalizeHostAddressOptions(options?: HostAddressOptions): _NormalizedHostAddressOptions {
  const allow = options?.allow === undefined ? [...HOST_ADDRESS_FAMILIES] : [...options.allow]
  for (const flag of ['allowSingleLabel', 'allowBrackets', 'allowPort'] as const) {
    const value = options?.[flag]
    if (value !== undefined && typeof value !== 'boolean') {
      throw new TypeError('HostAddressOptions.' + flag + ' must be a boolean')
    }
  }
  if (options?.allow !== undefined) {
    if (!Array.isArray(options.allow) || options.allow.some((family) => !(HOST_ADDRESS_FAMILIES as readonly string[]).includes(family))) {
      throw new TypeError('HostAddressOptions.allow must be an array of "ipv4", "ipv6" and/or "hostname"')
    }
  }
  let maxLength = options?.maxLength
  if (maxLength !== undefined) {
    if (typeof maxLength !== 'number' || !Number.isFinite(maxLength) || !Number.isInteger(maxLength) || maxLength <= 0) {
      throw new TypeError('HostAddressOptions.maxLength must be a positive integer')
    }
    if (maxLength > HOST_ADDRESS_MAX_LENGTH) maxLength = HOST_ADDRESS_MAX_LENGTH
  }
  if (options?.normalizeOutput !== undefined && options.normalizeOutput !== 'none' && options.normalizeOutput !== 'canonical') {
    throw new TypeError('HostAddressOptions.normalizeOutput must be "none" or "canonical"')
  }
  return {
    allow,
    allowSingleLabel: options?.allowSingleLabel === true,
    allowBrackets: options?.allowBrackets === true,
    allowPort: options?.allowPort === true,
    normalizeOutput: options?.normalizeOutput === 'canonical' ? 'canonical' : 'none',
    maxLength,
  }
}

function _isValidIPv4(input: string): boolean {
  const parts = input.split('.')
  if (parts.length !== 4) return false
  for (const part of parts) {
    if (!/^(?:0|[1-9]\d{0,2})$/.test(part)) return false
    if (Number(part) > 255) return false
  }
  return true
}

function _ipv4Octets(input: string): [number, number, number, number] | null {
  if (!_isValidIPv4(input)) return null
  const parts = input.split('.').map(Number)
  return [parts[0]!, parts[1]!, parts[2]!, parts[3]!]
}

function _isValidPort(input: string): boolean {
  if (!/^[1-9]\d{0,4}$/.test(input)) return false
  return Number(input) <= 65535
}

interface _ParsedIPv6 {
  canonical: string
}

function _parseIPv6(input: string): _ParsedIPv6 | null {
  if (input.length === 0 || input.length > HOST_ADDRESS_IPV6_MAX_LENGTH) return null
  if (!/^[0-9A-Fa-f:.]+$/.test(input)) return null
  const doubleIndex = input.indexOf('::')
  if (doubleIndex !== -1 && input.indexOf('::', doubleIndex + 2) !== -1) return null
  let headParts: string[]
  let tailParts: string[]
  if (doubleIndex !== -1) {
    const left = input.slice(0, doubleIndex)
    const right = input.slice(doubleIndex + 2)
    if (left.startsWith(':') || right.startsWith(':')) return null
    headParts = left === '' ? [] : left.split(':')
    tailParts = right === '' ? [] : right.split(':')
    if (headParts.some((part) => part === '') || tailParts.some((part) => part === '')) return null
  } else {
    headParts = input.split(':')
    tailParts = []
    if (headParts.some((part) => part === '')) return null
  }
  const parts = [...headParts, ...tailParts]
  const groups: number[] = []
  let sawIPv4 = false
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i]!
    if (part.includes('.')) {
      if (i !== parts.length - 1) return null
      const octets = _ipv4Octets(part)
      if (!octets) return null
      sawIPv4 = true
      groups.push((octets[0] << 8) | octets[1], (octets[2] << 8) | octets[3])
    } else {
      if (!/^[0-9A-Fa-f]{1,4}$/.test(part)) return null
      groups.push(parseInt(part, 16))
    }
  }
  if (doubleIndex !== -1) {
    if (groups.length >= 8) return null
    const zeros = new Array<number>(8 - groups.length).fill(0)
    let headGroupCount = 0
    for (const part of headParts) headGroupCount += part.includes('.') ? 2 : 1
    groups.splice(headGroupCount, 0, ...zeros)
  } else if (groups.length !== 8) {
    return null
  }
  if (groups.length !== 8) return null
  const isMapped = groups[0] === 0 && groups[1] === 0 && groups[2] === 0 && groups[3] === 0
    && groups[4] === 0 && groups[5] === 0xffff
  if (sawIPv4 && !isMapped) return null
  if (isMapped) {
    const hi = groups[6]!
    const lo = groups[7]!
    return { canonical: '::ffff:' + (hi >> 8) + '.' + (hi & 0xff) + '.' + (lo >> 8) + '.' + (lo & 0xff) }
  }
  let bestStart = -1
  let bestLength = 1
  let i = 0
  while (i < groups.length) {
    if (groups[i] !== 0) {
      i++
      continue
    }
    let j = i
    while (j < groups.length && groups[j] === 0) j++
    const run = j - i
    if (run > bestLength) {
      bestStart = i
      bestLength = run
    }
    i = j
  }
  const hex = (group: number): string => group.toString(16).toLowerCase()
  if (bestStart === -1) return { canonical: groups.map(hex).join(':') }
  const left = groups.slice(0, bestStart).map(hex).join(':')
  const right = groups.slice(bestStart + bestLength).map(hex).join(':')
  return { canonical: left + '::' + right }
}

function _isValidHostname(input: string, allowSingleLabel: boolean): boolean {
  if (input.length === 0 || input.length > HOST_ADDRESS_MAX_LENGTH) return false
  if (input.startsWith('.') || input.endsWith('.')) return false
  const labels = input.split('.')
  if (labels.length === 1 && !allowSingleLabel) return false
  for (const label of labels) {
    if (label.length < 1 || label.length > 63) return false
    if (!/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/.test(label)) return false
  }
  return true
}

function _trimAscii(value: string): string {
  return value.replace(/^[\t\n\f\r ]+|[\t\n\f\r ]+$/g, '')
}

export function validateHostAddress(input: string, options?: HostAddressOptions): HostAddressResult {
  const opts = _normalizeHostAddressOptions(options)
  const raw = typeof input === 'string' ? input : String(input ?? '')
  const trimmed = _trimAscii(raw)
  if (trimmed.length === 0) return { ok: false, code: 'EMPTY' }
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed)) return { ok: false, code: 'SCHEME_NOT_ALLOWED' }
  if (/\s/.test(trimmed)) return { ok: false, code: 'WHITESPACE_NOT_ALLOWED' }
  if (trimmed.includes('@')) return { ok: false, code: 'USERINFO_NOT_ALLOWED' }
  if (/[\/?#]/.test(trimmed)) return { ok: false, code: 'PATH_NOT_ALLOWED' }

  const bracketForm = trimmed.startsWith('[') || trimmed.includes('[') || trimmed.includes(']')
  if (bracketForm) {
    if (!opts.allowBrackets) return { ok: false, code: 'INVALID_BRACKETS' }
    const match = /^\[([^\]]+)\](?::([\s\S]*))?$/.exec(trimmed)
    if (!match) return { ok: false, code: 'INVALID_BRACKETS' }
    const inner = match[1]!
    const parsed = _parseIPv6(inner)
    if (!parsed) return { ok: false, code: 'INVALID_BRACKETS' }
    const portText = match[2]
    let portSuffix = ''
    if (portText !== undefined) {
      if (!opts.allowPort) return { ok: false, code: 'PORT_NOT_ALLOWED' }
      if (!_isValidPort(portText)) return { ok: false, code: 'INVALID_PORT' }
      portSuffix = ':' + portText
    }
    if (opts.maxLength !== undefined && inner.length > opts.maxLength) return { ok: false, code: 'TOO_LONG' }
    if (!opts.allow.includes('ipv6')) return { ok: false, code: 'FAMILY_NOT_ALLOWED' }
    const value = opts.normalizeOutput === 'canonical' ? '[' + parsed.canonical + ']' + portSuffix : trimmed
    return { ok: true, value, family: 'ipv6' }
  }

  const colonCount = (trimmed.match(/:/g) ?? []).length
  let host = trimmed
  let portSuffix = ''
  if (colonCount === 1) {
    if (!opts.allowPort) return { ok: false, code: 'PORT_NOT_ALLOWED' }
    const idx = trimmed.indexOf(':')
    const hostPart = trimmed.slice(0, idx)
    const portPart = trimmed.slice(idx + 1)
    if (hostPart === '') return { ok: false, code: 'INVALID_HOSTNAME' }
    if (portPart === '') return { ok: false, code: 'INVALID_PORT' }
    if (!_isValidPort(portPart)) return { ok: false, code: 'INVALID_PORT' }
    host = hostPart
    portSuffix = ':' + portPart
  }

  let family: HostAddressFamily
  let canonicalHost: string
  if (host.includes(':')) {
    const parsed = _parseIPv6(host)
    if (!parsed) return { ok: false, code: 'INVALID_IPV6' }
    family = 'ipv6'
    canonicalHost = parsed.canonical
  } else if (/^\d+(?:\.\d+)*$/.test(host)) {
    if (host.split('.').length !== 4) return { ok: false, code: 'INVALID_HOSTNAME' }
    if (!_isValidIPv4(host)) return { ok: false, code: 'INVALID_IPV4' }
    family = 'ipv4'
    canonicalHost = host
  } else {
    if (!_isValidHostname(host, opts.allowSingleLabel)) return { ok: false, code: 'INVALID_HOSTNAME' }
    family = 'hostname'
    canonicalHost = host.toLowerCase()
  }

  if (opts.maxLength !== undefined && host.length > opts.maxLength) return { ok: false, code: 'TOO_LONG' }
  if (!opts.allow.includes(family)) return { ok: false, code: 'FAMILY_NOT_ALLOWED' }
  const value = opts.normalizeOutput === 'canonical' ? canonicalHost + portSuffix : trimmed
  return { ok: true, value, family }
}
`
