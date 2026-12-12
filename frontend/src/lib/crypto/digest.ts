import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex } from '@noble/hashes/utils.js'

export { sha256, bytesToHex }

export function digestBlock(bytes: Uint8Array) {
  return bytesToHex(sha256(bytes))
}
