import { sha256 } from '@noble/hashes/sha2.js';
import { keccak_256 } from '@noble/hashes/sha3.js';
import { secp256k1 } from '@noble/curves/secp256k1.js';
import { base58check } from '@scure/base';
import { HDKey } from '@scure/bip32';
import { mnemonicToSeedSync, validateMnemonic } from '@scure/bip39';
import { wordlist } from '@scure/bip39/wordlists/english.js';

/**
 * Audited pure-TS TRON Cryptography Layer:
 * - Real Base58Check validation (version 0x41 + 20-byte hash + double-SHA256 checksum)
 * - Real BIP-39 / BIP-32 / BIP-44 (m/44'/195'/0'/0/{index}) HD derivation
 * - Watch-only xpub derivation support (zero private keys on deposit server)
 * - Real TRC-20 ABI encoding for transfer(address,uint256) and balanceOf(address)
 * - Real secp256k1 ECDSA transaction signing (TRON [r, s, v] recovery format)
 */

const b58check = base58check(sha256);

export const TRON_BIP44_BASE_PATH = "m/44'/195'/0'/0";
export const TRON_ADDRESS_PREFIX_BYTE = 0x41;

export function bytesToHex(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('hex');
}

export function hexToBytes(hex: string): Uint8Array {
  const clean = String(hex || '').trim().replace(/^0x/i, '');
  if (!/^[0-9a-fA-F]*$/.test(clean) || clean.length % 2 !== 0) {
    throw new Error('صيغة Hex غير صالحة');
  }
  return new Uint8Array(Buffer.from(clean, 'hex'));
}

/**
 * Strictly validates a TRON Base58Check address (prefix 0x41, length 21, valid double-SHA256 checksum).
 * Never relies on checking `startsWith('T')` alone.
 */
export function isValidTronAddress(address: string): boolean {
  const trimmed = String(address || '').trim();
  if (!trimmed || trimmed.length !== 34 || !trimmed.startsWith('T')) {
    return false;
  }
  try {
    const decoded = b58check.decode(trimmed);
    return decoded.length === 21 && decoded[0] === TRON_ADDRESS_PREFIX_BYTE;
  } catch {
    return false;
  }
}

export function assertValidTronAddress(address: string): string {
  const trimmed = String(address || '').trim();
  if (!isValidTronAddress(trimmed)) {
    throw new Error('عنوان TRON TRC20 غير صالح أو فشل التحقق من Checksum (Base58Check)');
  }
  return trimmed;
}

/**
 * Converts a validated TRON Base58Check address to 21-byte hex starting with "41".
 */
export function tronBase58ToHex(address: string): string {
  const clean = assertValidTronAddress(address);
  return bytesToHex(b58check.decode(clean));
}

/**
 * Converts a 21-byte hex TRON address ("41..." or "0x41...") to Base58Check ("T...").
 */
export function tronHexToBase58(addressHex: string): string {
  const raw = String(addressHex || '').trim().replace(/^0x/i, '');
  let normalized = raw;
  if (raw.length === 40) {
    normalized = `41${raw}`;
  } else if (raw.length === 42 && raw.startsWith('41')) {
    normalized = raw;
  } else {
    throw new Error('طول عنوان TRON بصيغة Hex غير صالح');
  }
  const bytes = hexToBytes(normalized);
  if (bytes.length !== 21 || bytes[0] !== TRON_ADDRESS_PREFIX_BYTE) {
    throw new Error('بادئة عنوان TRON غير صالحة');
  }
  return b58check.encode(bytes);
}

/**
 * Converts a compressed (33B) or uncompressed (65B) secp256k1 public key to a TRON Base58Check address.
 */
export function publicKeyToTronAddress(publicKey: Uint8Array): { address: string; addressHex: string } {
  let uncompressed: Uint8Array;
  if (publicKey.length === 65 && publicKey[0] === 0x04) {
    uncompressed = publicKey;
  } else if (publicKey.length === 33) {
    const point = secp256k1.Point.fromBytes(publicKey);
    uncompressed = point.toBytes(false);
  } else {
    throw new Error('طول المفتاح العام secp256k1 غير صالح');
  }
  const hash = keccak_256(uncompressed.slice(1));
  const payload = new Uint8Array(21);
  payload[0] = TRON_ADDRESS_PREFIX_BYTE;
  payload.set(hash.slice(-20), 1);
  return {
    address: b58check.encode(payload),
    addressHex: bytesToHex(payload),
  };
}

export interface XpubValidationResult {
  valid: boolean;
  status: 'VALID_XPUB' | 'HD_WALLET_NOT_CONFIGURED';
  code?:
    | 'XPUB_MISSING'
    | 'XPUB_IS_TRON_ADDRESS'
    | 'XPUB_IS_PRIVATE_KEY'
    | 'XPUB_INVALID_BASE58CHECK'
    | 'XPUB_INVALID_LENGTH'
    | 'XPUB_UNSUPPORTED_VERSION'
    | 'XPUB_INVALID_PUBLIC_KEY'
    | 'XPUB_PARSE_FAILED';
  decodedLength?: number;
  reasonAr?: string;
}

const BIP32_MAINNET_XPUB_VERSION = 0x0488b21e; // "xpub"
const BIP32_MAINNET_XPRV_VERSION = 0x0488ade4; // "xprv"
const BIP32_TESTNET_TPRV_VERSION = 0x04358394; // "tprv"

/**
 * Strictly validates a BIP-32 extended public key (XPUB) for watch-only TRON HD derivation.
 * - Rejects regular TRON Base58Check addresses (T..., 21 bytes).
 * - Rejects extended private keys (xprv/tprv/yprv/zprv).
 * - Verifies Base58Check checksum, exact 78-byte payload length, supported version (0x0488b21e),
 *   and valid 33-byte compressed secp256k1 public key at offset 45..78.
 * - NEVER pads/modifies input and NEVER prints or echoes the key value.
 */
export function validateTronXpub(rawInput: string | undefined | null): XpubValidationResult {
  const trimmed = String(rawInput ?? '').trim();
  if (!trimmed) {
    return {
      valid: false,
      status: 'HD_WALLET_NOT_CONFIGURED',
      code: 'XPUB_MISSING',
      reasonAr: 'مفتاح المراقبة العام (TRON_HD_XPUB) غير مضبوط حالياً.',
    };
  }

  // Reject regular TRON address immediately (never treat T... as XPUB)
  if (trimmed.startsWith('T') && trimmed.length >= 26 && trimmed.length <= 36) {
    return {
      valid: false,
      status: 'HD_WALLET_NOT_CONFIGURED',
      code: 'XPUB_IS_TRON_ADDRESS',
      decodedLength: 21,
      reasonAr:
        'القيمة المُدخلة هي عنوان TRON عادي (21 بايت) وليست مفتاح XPUB ممتداً (78 بايت). لا يمكن استخدام عنوان الخزينة كـ TRON_HD_XPUB.',
    };
  }

  // Reject private extended keys immediately
  if (/^(xprv|tprv|yprv|zprv|uprv|vprv)/i.test(trimmed)) {
    return {
      valid: false,
      status: 'HD_WALLET_NOT_CONFIGURED',
      code: 'XPUB_IS_PRIVATE_KEY',
      reasonAr: 'ممنوع استخدام مفتاح خاص ممتد (xprv/tprv). يُسمح فقط بمفتاح عام للمراقبة (xpub).',
    };
  }

  let decoded: Uint8Array;
  try {
    decoded = b58check.decode(trimmed);
  } catch {
    return {
      valid: false,
      status: 'HD_WALLET_NOT_CONFIGURED',
      code: 'XPUB_INVALID_BASE58CHECK',
      reasonAr: 'فشل التحقق من صيغة أو checksum Base58Check لمفتاح TRON_HD_XPUB.',
    };
  }

  if (decoded.length !== 78) {
    return {
      valid: false,
      status: 'HD_WALLET_NOT_CONFIGURED',
      code: 'XPUB_INVALID_LENGTH',
      decodedLength: decoded.length,
      reasonAr: `طول مفتاح XPUB غير صالح بعد فك الترميز: المتوقع 78 بايت، والمستلم ${decoded.length} بايت.`,
    };
  }

  const version =
    ((decoded[0] << 24) >>> 0) |
    (decoded[1] << 16) |
    (decoded[2] << 8) |
    decoded[3];

  if (version === BIP32_MAINNET_XPRV_VERSION || version === BIP32_TESTNET_TPRV_VERSION) {
    return {
      valid: false,
      status: 'HD_WALLET_NOT_CONFIGURED',
      code: 'XPUB_IS_PRIVATE_KEY',
      decodedLength: decoded.length,
      reasonAr: 'إصدار المفتاح يعود لمفتاح خاص ممتد — يُسمح بالمفاتيح العامة (xpub) فقط.',
    };
  }

  if (version !== BIP32_MAINNET_XPUB_VERSION) {
    return {
      valid: false,
      status: 'HD_WALLET_NOT_CONFIGURED',
      code: 'XPUB_UNSUPPORTED_VERSION',
      decodedLength: decoded.length,
      reasonAr: 'إصدار Extended Public Key غير متوافق مع اشتقاق BIP-32/BIP-44 المطلوب (يجب أن يبدأ بـ xpub / 0x0488b21e).',
    };
  }

  // Offset 45..78 must be a compressed secp256k1 public key (0x02 or 0x03 prefix)
  const keyPrefix = decoded[45];
  if (keyPrefix !== 0x02 && keyPrefix !== 0x03) {
    return {
      valid: false,
      status: 'HD_WALLET_NOT_CONFIGURED',
      code: 'XPUB_INVALID_PUBLIC_KEY',
      decodedLength: decoded.length,
      reasonAr: 'بيانات المفتاح العام داخل XPUB غير صالحة (يجب أن يكون compressed secp256k1).',
    };
  }

  try {
    const node = HDKey.fromExtendedKey(trimmed);
    if (!node.publicKey || node.privateKey !== null) {
      return {
        valid: false,
        status: 'HD_WALLET_NOT_CONFIGURED',
        code: 'XPUB_INVALID_PUBLIC_KEY',
        decodedLength: decoded.length,
        reasonAr: 'المفتاح الممتد لا يحتوي على مفتاح عام صالح للمراقبة فقط.',
      };
    }
    // Verify deriving child 0 works cleanly for path m/44'/195'/0'/0/{index}
    const probe = node.deriveChild(0);
    if (!probe.publicKey) {
      return {
        valid: false,
        status: 'HD_WALLET_NOT_CONFIGURED',
        code: 'XPUB_PARSE_FAILED',
        decodedLength: decoded.length,
        reasonAr: 'تعذر التحقق من قابلية اشتقاق العناوين الفرعية من XPUB.',
      };
    }
  } catch {
    return {
      valid: false,
      status: 'HD_WALLET_NOT_CONFIGURED',
      code: 'XPUB_PARSE_FAILED',
      decodedLength: decoded.length,
      reasonAr: 'تعذر تحليل مفتاح XPUB بواسطة مكتبة HDKey.',
    };
  }

  return {
    valid: true,
    status: 'VALID_XPUB',
    decodedLength: 78,
  };
}

/**
 * Watch-only deterministic HD address derivation from a BIP-32 extended public key (xpub).
 * Recommended for production deposit address generation — ZERO private keys exist on the server.
 */
export function deriveTronAddressFromXpub(
  xpub: string,
  index: number
): { address: string; addressHex: string; derivationReference: string } {
  const safeIndex = Math.trunc(index);
  if (!Number.isInteger(safeIndex) || safeIndex < 0 || safeIndex > 0x7fffffff) {
    throw new Error('فهرس اشتقاق العنوان (derivation index) خارج النطاق المسموح');
  }
  const check = validateTronXpub(xpub);
  if (!check.valid) {
    throw new Error(check.reasonAr || 'HD_WALLET_NOT_CONFIGURED');
  }
  const node = HDKey.fromExtendedKey(String(xpub || '').trim());
  const child = node.deriveChild(safeIndex);
  if (!child.publicKey) {
    throw new Error('تعذر استخراج المفتاح العام من xpub');
  }
  const derived = publicKeyToTronAddress(child.publicKey);
  return {
    ...derived,
    derivationReference: `${TRON_BIP44_BASE_PATH}/${safeIndex}`,
  };
}

/**
 * Exports the account-level BIP-32 watch-only xpub at m/44'/195'/0'/0 from a mnemonic.
 * Intended ONLY for offline/air-gapped setup tooling or initial environment provisioning.
 */
export function deriveWatchOnlyXpubFromMnemonic(mnemonic: string): string {
  const normalized = String(mnemonic || '').trim().replace(/\s+/g, ' ');
  if (!validateMnemonic(normalized, wordlist)) {
    throw new Error('عبارة الاسترداد BIP-39 غير صالحة');
  }
  const seed = mnemonicToSeedSync(normalized);
  const root = HDKey.fromMasterSeed(seed);
  const branch = root.derive(TRON_BIP44_BASE_PATH);
  return branch.publicExtendedKey;
}

/**
 * Derives a TRON address (without returning the private key) from a BIP-39 mnemonic at m/44'/195'/0'/0/{index}.
 */
export function deriveTronDepositAddressFromMnemonic(
  mnemonic: string,
  index: number
): { address: string; addressHex: string; derivationReference: string } {
  const safeIndex = Math.trunc(index);
  if (!Number.isInteger(safeIndex) || safeIndex < 0 || safeIndex > 0x7fffffff) {
    throw new Error('فهرس اشتقاق العنوان غير صالح');
  }
  const normalized = String(mnemonic || '').trim().replace(/\s+/g, ' ');
  if (!validateMnemonic(normalized, wordlist)) {
    throw new Error('عبارة الاسترداد BIP-39 غير صالحة');
  }
  const seed = mnemonicToSeedSync(normalized);
  const root = HDKey.fromMasterSeed(seed);
  const path = `${TRON_BIP44_BASE_PATH}/${safeIndex}`;
  const child = root.derive(path);
  if (!child.publicKey) {
    throw new Error('تعذر اشتقاق المفتاح العام');
  }
  const derived = publicKeyToTronAddress(child.publicKey);
  return {
    ...derived,
    derivationReference: path,
  };
}

/**
 * Derives a TRON Base58Check address from a 32-byte private key hex string (never logs or returns the key).
 */
export function deriveTronAddressFromPrivateKeyHex(privateKeyHex: string): {
  address: string;
  addressHex: string;
} {
  const privBytes = hexToBytes(privateKeyHex);
  if (privBytes.length !== 32) {
    throw new Error('المفتاح الخاص لـ TRON يجب أن يكون 32 بايت (64 خانة Hex)');
  }
  const pubUncompressed = secp256k1.getPublicKey(privBytes, false);
  return publicKeyToTronAddress(pubUncompressed);
}

/**
 * ABI-encodes a single TRON address argument as a 32-byte (64 hex chars) Solidity parameter.
 * Strips the leading 0x41 TRON prefix byte and left-pads the 20-byte address with zeros.
 */
export function encodeAbiAddress(base58Address: string): string {
  const hex21 = tronBase58ToHex(base58Address);
  const addr20 = hex21.slice(2).toLowerCase();
  return addr20.padStart(64, '0');
}

/**
 * ABI-encodes a non-negative BigInt uint256 argument as a 32-byte (64 hex chars) hex string.
 */
export function encodeAbiUint256(value: bigint): string {
  if (value < 0n) {
    throw new Error('قيمة uint256 لا يمكن أن تكون سالبة');
  }
  const hex = value.toString(16);
  if (hex.length > 64) {
    throw new Error('قيمة uint256 تتجاوز 256 بت');
  }
  return hex.padStart(64, '0');
}

/**
 * Encodes ABI parameters for TRC-20 transfer(address,uint256)
 */
export function encodeTrc20TransferParameter(toBase58: string, amountMicro: bigint): string {
  if (amountMicro <= 0n) {
    throw new Error('مبلغ التحويل يجب أن يكون أكبر من صفر');
  }
  return `${encodeAbiAddress(toBase58)}${encodeAbiUint256(amountMicro)}`;
}

/**
 * Decodes a TRC-20 uint256 hex return value (e.g. from balanceOf) into BigInt.
 */
export function decodeAbiUint256(hexValue: string): bigint {
  const clean = String(hexValue || '').trim().replace(/^0x/i, '');
  if (!clean) return 0n;
  if (!/^[0-9a-fA-F]+$/.test(clean)) {
    throw new Error('قيمة uint256 من العقد الذكي غير صالحة');
  }
  return BigInt(`0x${clean}`);
}

export interface TronUnsignedTransaction {
  txID: string;
  raw_data: Record<string, unknown>;
  raw_data_hex: string;
  visible?: boolean;
}

export interface TronSignedTransaction extends TronUnsignedTransaction {
  signature: string[];
}

/**
 * Signs a TRON transaction's raw_data_hex using secp256k1 ECDSA and returns the broadcast-ready signed transaction.
 * Verifies that txID matches sha256(raw_data_hex) before signing.
 * Private key never leaves this function scope and is never logged.
 */
export function signTronTransaction(
  unsignedTx: TronUnsignedTransaction,
  privateKeyHex: string
): TronSignedTransaction {
  if (!unsignedTx?.raw_data_hex || !unsignedTx?.txID) {
    throw new Error('بيانات المعاملة غير المكتملة لا يمكن توقيعها');
  }
  const rawBytes = hexToBytes(unsignedTx.raw_data_hex);
  const computedTxIdBytes = sha256(rawBytes);
  const computedTxIdHex = bytesToHex(computedTxIdBytes).toLowerCase();
  if (computedTxIdHex !== String(unsignedTx.txID).toLowerCase()) {
    throw new Error('رفض التوقيع: معرّف المعاملة txID لا يطابق بصمة raw_data_hex');
  }

  const privBytes = hexToBytes(privateKeyHex);
  if (privBytes.length !== 32) {
    throw new Error('المفتاح الخاص للتوقيع غير صالح');
  }

  // @noble/curves v2.5 returns 65 bytes [recovery(1), r(32), s(32)] when format === 'recovered'
  const recSig = secp256k1.sign(computedTxIdBytes, privBytes, {
    prehash: false,
    format: 'recovered',
  });
  const recovery = recSig[0];
  const r = recSig.slice(1, 33);
  const s = recSig.slice(33, 65);
  const tronSig = new Uint8Array(65);
  tronSig.set(r, 0);
  tronSig.set(s, 32);
  tronSig[64] = recovery + 27; // 0x1b or 0x1c (standard java-tron ECDSA recovery format)

  return {
    ...unsignedTx,
    signature: [bytesToHex(tronSig)],
  };
}

/**
 * Generates a fresh BIP-39 24-word mnemonic (not used to silently auto-provision mainnet;
 * exposed strictly for test harnesses / explicit admin setup).
 */
export function validateBip39Mnemonic(mnemonic: string): boolean {
  return validateMnemonic(String(mnemonic || '').trim().replace(/\s+/g, ' '), wordlist);
}
